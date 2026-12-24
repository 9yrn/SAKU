use crate::db::{
    append_message, append_message_full, get_agent_growth, get_json_or_default, get_messages,
    normalize_avatar_id, now_unix, open_db_fast, record_agent_interaction, BehaviorConfig,
    ChatMessage, CollaborationTurn, RoutingConfig, VaultActionRecord,
};
use crate::learning::{
    compute_context_budget, get_top_playbook_rules, retrieve_similar_exemplars,
    save_last_applied_rules,
};
use crate::llm::{
    self, run_llm_completion, run_llm_completion_with_learning, run_llm_turn_with_tools,
    StreamEventPayload,
};
use crate::vault::{
    classify_task_agent, extract_vault_save_blocks, plan_friend_delegations, sync_growth_markdown,
};
use crate::vault_auth::should_shield_ai_vault;
use crate::{
    execute_vault_write, is_trivial_greeting, mcp, search, secrets, tools, web, AppState,
    ContextScope, DROP_SEQ,
};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, State};

pub(crate) async fn execute_send_chat_message(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    prompt: String,
    behavior: BehaviorConfig,
    provider_override: Option<String>,
    model_override: Option<String>,
    context_scope: Option<ContextScope>,
    auto_route: Option<bool>,
    autonomous_handoffs: Option<bool>,
    allow_vault_writes: Option<bool>,
    verify_pass: Option<bool>,
    web_mode: Option<String>,
) -> Result<ChatMessage, String> {
    let clean_prompt = prompt.trim();
    if clean_prompt.is_empty() {
        return Err("Message cannot be empty.".into());
    }

    let mut effective_behavior = behavior.clone();
    let (routed_avatar, route_reason) = if auto_route == Some(true) {
        if llm::is_builtin_catalog_personality_prompt(&effective_behavior.personality_prompt) {
            effective_behavior.personality_prompt.clear();
        }
        let (picked, reason) = classify_task_agent(clean_prompt);
        effective_behavior.avatar_id = picked.clone();
        match picked.as_str() {
            "ren" => {
                effective_behavior.mode = "think".into();
                effective_behavior.directness = 32;
                effective_behavior.rigor = 35;
            }
            "nori" => {
                effective_behavior.mode = "deep".into();
                effective_behavior.directness = 30;
                effective_behavior.rigor = 95;
            }
            "mika" => {
                effective_behavior.mode = "brief".into();
                effective_behavior.directness = 86;
                effective_behavior.proactivity = 88;
                effective_behavior.rigor = 82;
            }
            "kumo" => {
                effective_behavior.mode = "ghost".into();
                effective_behavior.directness = 96;
                effective_behavior.proactivity = 15;
                effective_behavior.rigor = 75;
            }
            _ => {
                effective_behavior.mode = "think".into();
                effective_behavior.directness = 48;
                effective_behavior.proactivity = 65;
                effective_behavior.rigor = 65;
            }
        }
        (picked, Some(reason))
    } else {
        let norm = normalize_avatar_id(&behavior.avatar_id).to_string();
        effective_behavior.avatar_id = norm.clone();
        (norm, None)
    };

    let (mut routing, effective_provider, active_model, api_key, growth) = state.with_db(|conn| {
        let routing: RoutingConfig = get_json_or_default(conn, "routing")?;
        let eff_provider = provider_override
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(routing.default_provider.as_str())
            .to_string();
        let active_model = routing.resolve_active_model(&eff_provider, model_override.as_deref());
        let key = if eff_provider == "ollama" || eff_provider == "local" {
            None
        } else {
            crate::secrets::get_secret(conn, &format!("api_key:{eff_provider}"))?
        };
        let growth = get_agent_growth(conn, &routed_avatar)?;
        append_message(
            conn,
            &conversation_id,
            "user",
            clean_prompt,
            &[],
            &effective_behavior.mode,
        )?;
        Ok((routing, eff_provider, active_model, key, growth))
    })?;
    if effective_provider == "local" {
        routing.local_url = state.local_runtime.ensure_running(&active_model).await?;
    }
    let budget = compute_context_budget(&effective_provider, &active_model);

    if auto_route == Some(true) {
        let _ = app.emit(
            "saku://chat-stream",
            StreamEventPayload {
                conversation_id: conversation_id.clone(),
                state: "assigned".into(),
                agent_id: Some(routed_avatar.clone()),
                route_reason: route_reason.clone(),
                ..Default::default()
            },
        );
    }

    let _ = app.emit(
        "saku://chat-stream",
        StreamEventPayload {
            conversation_id: conversation_id.clone(),
            state: "retrieving".into(),
            ..Default::default()
        },
    );

    let eff_web_mode = web_mode.as_deref().unwrap_or("auto");
    let has_explicit_scope = context_scope.as_ref().is_some_and(|s| {
        s.doc_ids.as_ref().is_some_and(|d| !d.is_empty())
            || s.folders.as_ref().is_some_and(|f| !f.is_empty())
            || !s.shared_notes.is_empty()
    });
    let skip_retrieval = is_trivial_greeting(clean_prompt) && !has_explicit_scope;

    let want_web = !skip_retrieval && web::detect_web_intent(clean_prompt, eff_web_mode) != web::WebIntent::None;
    if want_web {
        let _ = app.emit(
            "saku://chat-stream",
            StreamEventPayload {
                conversation_id: conversation_id.clone(),
                state: "searching_web".into(),
                ..Default::default()
            },
        );
    }

    let (has_ollama_chunks, brave_key) = if skip_retrieval {
        (false, None)
    } else {
        let has_ol = state.with_db(|conn| Ok(search::db_has_ollama_embeddings(conn)))?;
        // Read Keychain outside AppState.db mutex so an OS prompt never stalls other panes.
        let brave = if want_web {
            let conn = open_db_fast(&state.db_path)?;
            crate::secrets::get_secret(&conn, "api_key:brave")?
        } else {
            None
        };
        (has_ol, brave)
    };

    let (local_embed_res, web_citations) = if skip_retrieval {
        ((Vec::new(), "local-hash".to_string()), Vec::new())
    } else {
        tokio::join!(
            search::embed_query_for_db(has_ollama_chunks, clean_prompt, Some(&routing.ollama_url)),
            async {
                if want_web {
                    web::gather_web_citations_with_key(
                        clean_prompt,
                        eff_web_mode,
                        brave_key.as_deref(),
                    )
                    .await
                } else {
                    Vec::new()
                }
            }
        )
    };
    let (qvec, qbackend) = local_embed_res;
    let initial_web_tainted = !web_citations.is_empty();

    let handoff_plan = if skip_retrieval {
        Vec::new()
    } else {
        plan_friend_delegations(
            &routed_avatar,
            clean_prompt,
            autonomous_handoffs.unwrap_or(false),
        )
    };
    let shield_vault = if skip_retrieval {
        false
    } else {
        state.with_db(|conn| {
            let mut session = state
                .vault_auth
                .lock()
                .map_err(|_| "vault auth lock poisoned".to_string())?;
            Ok(should_shield_ai_vault(conn, &mut session, now_unix()))
        })?
    };

    let (citations, history, playbook_rules, exemplars, delegate_growths) = state.with_db(|conn| {
        let mut citations = if skip_retrieval {
            Vec::new()
        } else {
            let mut local_hits = search::hybrid_search_scoped(
                conn,
                clean_prompt,
                &qvec,
                &qbackend,
                effective_behavior.recency_bias,
                budget.max_chunks,
                context_scope.as_ref(),
            )?;
            if shield_vault {
                let vault_prefix = state.vault_path.to_string_lossy().to_string();
                local_hits.retain(|c| !c.path_or_ref.starts_with(&vault_prefix));
            }
            local_hits
        };
        citations.extend(web_citations);
        let all_msgs = get_messages(conn, &conversation_id)?;
        let compact_history = llm::select_epoch_history(&all_msgs, budget.max_history_msgs);
        let playbook_rules =
            get_top_playbook_rules(conn, &routed_avatar, budget.max_playbook_rules)?;
        let exemplars =
            retrieve_similar_exemplars(conn, &routed_avatar, clean_prompt, budget.max_exemplars)?;
        let mut del_growths = Vec::with_capacity(handoff_plan.len());
        for (delegate_id, _) in &handoff_plan {
            del_growths.push(get_agent_growth(conn, delegate_id)?);
        }
        Ok((citations, compact_history, playbook_rules, exemplars, del_growths))
    })?;

    // Keep full UI citation snippets, pass query-dense compressed snippets to the LLM for fast prefill.
    let prompt_citations =
        search::compress_citations_for_query(clean_prompt, &citations, budget.max_snippet_chars);

    let _ = app.emit(
        "saku://chat-stream",
        StreamEventPayload {
            conversation_id: conversation_id.clone(),
            state: "retrieving".into(),
            citations: Some(citations.clone()),
            ..Default::default()
        },
    );

    let shared_notes = context_scope
        .as_ref()
        .map(|s| s.shared_notes.as_slice())
        .unwrap_or(&[]);

    let mut delegate_futs = Vec::with_capacity(handoff_plan.len());
    for ((delegate_id, subtask), delegate_growth) in handoff_plan.into_iter().zip(delegate_growths) {
        let mut delegate_behavior = effective_behavior.clone();
        delegate_behavior.avatar_id = delegate_id.clone();
        if llm::is_builtin_catalog_personality_prompt(&delegate_behavior.personality_prompt) {
            delegate_behavior.personality_prompt.clear();
        }
        delegate_behavior.max_tokens_override = Some(420);
        let delegate_history = vec![ChatMessage {
            id: 0,
            conversation_id: conversation_id.clone(),
            role: "user".into(),
            content: subtask.clone(),
            citations: vec![],
            created_at: now_unix(),
            agent_id: None,
            route_reason: None,
            collab_turns: vec![],
            vault_actions: vec![],
        }];
        let app_ref = &app;
        let conv_ref = &conversation_id;
        let routing_ref = &routing;
        let key_ref = api_key.as_deref();
        let prompt_cites_ref = &prompt_citations;
        let prov_ref = effective_provider.as_str();
        let mod_ref = model_override.as_deref();
        delegate_futs.push(async move {
            let res = run_llm_completion(
                app_ref,
                conv_ref,
                routing_ref,
                &delegate_behavior,
                key_ref,
                &delegate_history,
                prompt_cites_ref,
                Some(prov_ref),
                mod_ref,
                shared_notes,
                Some(&delegate_growth),
                false,
                &[],
                false,
            )
            .await;
            (delegate_id, subtask, res)
        });
    }
    let mut collab_turns: Vec<CollaborationTurn> = Vec::new();
    let delegate_results = futures_util::future::join_all(delegate_futs).await;
    for (delegate_id, subtask, delegate_res) in delegate_results {
        if let Ok(delegate_reply) = delegate_res {
            if let Ok(g) = state.with_db(|conn| record_agent_interaction(conn, &delegate_id, &subtask)) {
                let _ = sync_growth_markdown(&state.vault_path, &g);
            }
            let turn = CollaborationTurn {
                from_avatar: routed_avatar.clone(),
                to_avatar: delegate_id,
                request: subtask,
                response: delegate_reply.trim().to_string(),
            };
            let _ = app.emit(
                "saku://chat-stream",
                StreamEventPayload {
                    conversation_id: conversation_id.clone(),
                    state: "collab".into(),
                    collab_turn: Some(turn.clone()),
                    ..Default::default()
                },
            );
            collab_turns.push(turn);
        }
    }

    let allow_writes = allow_vault_writes.unwrap_or(false);
    let mut turn_tainted = initial_web_tainted;
    let completion_res = if verify_pass == Some(true) {
        let draft = run_llm_completion_with_learning(
            &app,
            &conversation_id,
            &routing,
            &effective_behavior,
            api_key.as_deref(),
            &history,
            &prompt_citations,
            Some(&effective_provider),
            model_override.as_deref(),
            shared_notes,
            Some(&growth),
            allow_writes,
            &collab_turns,
            false,
            &playbook_rules,
            &exemplars,
            budget.max_snippet_chars,
            budget.max_memories,
        )
        .await;
        match draft {
            Ok(draft_text) => {
                let _ = app.emit(
                    "saku://chat-stream",
                    StreamEventPayload {
                        conversation_id: conversation_id.clone(),
                        state: "verifying".into(),
                        ..Default::default()
                    },
                );
                let verify_history = vec![
                    ChatMessage {
                        id: 0,
                        conversation_id: conversation_id.clone(),
                        role: "user".into(),
                        content: clean_prompt.to_string(),
                        citations: vec![],
                        created_at: now_unix(),
                        agent_id: None,
                        route_reason: None,
                        collab_turns: vec![],
                        vault_actions: vec![],
                    },
                    ChatMessage {
                        id: 0,
                        conversation_id: conversation_id.clone(),
                        role: "assistant".into(),
                        content: draft_text,
                        citations: vec![],
                        created_at: now_unix(),
                        agent_id: None,
                        route_reason: None,
                        collab_turns: vec![],
                        vault_actions: vec![],
                    },
                    ChatMessage {
                        id: 0,
                        conversation_id: conversation_id.clone(),
                        role: "user".into(),
                        content: format!(
                            "Carefully self-check your draft against the question, your <ace_playbook> rules, and any retrieved [S1]/[S2] sources. Fix any factual inaccuracy or citation error while strictly preserving your <voice_constitution> voice, structure, and cadence (do not flatten into generic prose). Output ONLY the final improved reply.\n<voice_anchor>{}</voice_anchor>",
                            llm::voice_anchor_for(&routed_avatar)
                        ),
                        citations: vec![],
                        created_at: now_unix(),
                        agent_id: None,
                        route_reason: None,
                        collab_turns: vec![],
                        vault_actions: vec![],
                    },
                ];
                run_llm_completion_with_learning(
                    &app,
                    &conversation_id,
                    &routing,
                    &effective_behavior,
                    api_key.as_deref(),
                    &verify_history,
                    &prompt_citations,
                    Some(&effective_provider),
                    model_override.as_deref(),
                    shared_notes,
                    Some(&growth),
                    allow_writes,
                    &collab_turns,
                    true,
                    &playbook_rules,
                    &[],
                    budget.max_snippet_chars,
                    budget.max_memories,
                )
                .await
            }
            Err(e) => Err(e),
        }
    } else {
        let available_tools = if skip_retrieval {
            Vec::new()
        } else {
            let mut list = tools::builtin_tool_specs(eff_web_mode != "off", allow_writes);
            if let Ok(servers) = state.with_db(mcp::list_mcp_servers_from_db) {
                list.extend(tools::mcp_tools_to_specs(&servers));
            }
            list
        };
        let mut extra_msgs: Vec<(String, String)> = Vec::new();
        let mut hop = 0usize;
        loop {
            let hop_tools: &[tools::ToolSpec] = if tools::run_bounded_tool_loop_check(hop) {
                &available_tools
            } else {
                &[]
            };
            let turn_res = run_llm_turn_with_tools(
                &app,
                &conversation_id,
                &routing,
                &effective_behavior,
                api_key.as_deref(),
                &history,
                &prompt_citations,
                Some(&effective_provider),
                model_override.as_deref(),
                shared_notes,
                Some(&growth),
                allow_writes,
                &collab_turns,
                true,
                &playbook_rules,
                &exemplars,
                budget.max_snippet_chars,
                budget.max_memories,
                hop_tools,
                &extra_msgs,
            )
            .await;

            match turn_res {
                Err(e) => break Err(e),
                Ok(outcome) => {
                    if outcome.tool_calls.is_empty() || !tools::run_bounded_tool_loop_check(hop) {
                        let final_text = if outcome.text.trim().is_empty() {
                            "I ran the requested checks but did not generate a final summary. Please try rephrasing your question.".to_string()
                        } else {
                            outcome.text
                        };
                        break Ok(final_text);
                    }
                    hop += 1;
                    let mut tool_summary_lines = Vec::new();
                    for tc in &outcome.tool_calls {
                        let Some(spec) = available_tools.iter().find(|s| s.name == tc.name) else {
                            tool_summary_lines.push(format!("Tool '{}' is unavailable.", tc.name));
                            continue;
                        };
                        match tools::classify_tool_action(spec, turn_tainted) {
                            tools::ToolDecision::AutoExecute => {
                                if tc.name == "search_vault" {
                                    let q = tc
                                        .arguments
                                        .get("query")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(clean_prompt);
                                    let lim = tc
                                        .arguments
                                        .get("limit")
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(4)
                                        .clamp(1, 6) as usize;
                                    let (tqvec, tqbackend) = search::embed_query_for_db(
                                        has_ollama_chunks,
                                        q,
                                        Some(&routing.ollama_url),
                                    )
                                    .await;
                                    let hits = state
                                        .with_db(|conn| {
                                            let mut res = search::hybrid_search_scoped(
                                                conn,
                                                q,
                                                &tqvec,
                                                &tqbackend,
                                                effective_behavior.recency_bias,
                                                lim,
                                                context_scope.as_ref(),
                                            )?;
                                            if shield_vault {
                                                let vp = state.vault_path.to_string_lossy().to_string();
                                                res.retain(|c| !c.path_or_ref.starts_with(&vp));
                                            }
                                            Ok(res)
                                        })
                                        .unwrap_or_default();
                                    let text = hits
                                        .iter()
                                        .map(|h| format!("{} ({}): {}", h.doc_title, h.heading, h.snippet))
                                        .collect::<Vec<_>>()
                                        .join("\n---\n");
                                    tool_summary_lines.push(tools::wrap_untrusted_tool_output(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "No matching vault notes found." } else { &text },
                                    ));
                                } else if tc.name == "web_search" {
                                    turn_tainted = true;
                                    let q = tc
                                        .arguments
                                        .get("query")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(clean_prompt);
                                    let w_hits = web::gather_web_citations_with_key(
                                        q,
                                        "on",
                                        brave_key.as_deref(),
                                    )
                                    .await;
                                    let text = w_hits
                                        .iter()
                                        .map(|c| format!("{} [{}]: {}", c.doc_title, c.path_or_ref, c.snippet))
                                        .collect::<Vec<_>>()
                                        .join("\n---\n");
                                    tool_summary_lines.push(tools::wrap_untrusted_tool_output(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "No live web results found." } else { &text },
                                    ));
                                } else if tc.name == "fetch_url" {
                                    turn_tainted = true;
                                    let u = tc.arguments.get("url").and_then(|v| v.as_str()).unwrap_or("");
                                    let w_hits = web::gather_web_citations_with_key(u, "on", None).await;
                                    let text = w_hits
                                        .iter()
                                        .map(|c| format!("{} [{}]: {}", c.doc_title, c.path_or_ref, c.snippet))
                                        .collect::<Vec<_>>()
                                        .join("\n---\n");
                                    tool_summary_lines.push(tools::wrap_untrusted_tool_output(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "Could not read that URL." } else { &text },
                                    ));
                                } else if let Some((srv_id, raw_tool)) = tools::parse_mcp_namespaced_tool(&tc.name) {
                                    turn_tainted = true;
                                    let loaded = state.with_db(|conn| {
                                        let servers = mcp::list_mcp_servers_from_db(conn)?;
                                        let srv = servers
                                            .into_iter()
                                            .find(|s| s.id == srv_id)
                                            .ok_or_else(|| format!("MCP server '{srv_id}' not found."))?;
                                        let tok = secrets::get_secret(conn, &format!("mcp_token:{srv_id}"))?;
                                        Ok((srv, tok))
                                    });
                                    let out_text = match loaded {
                                        Ok((srv, tok)) => mcp::call_server_tool(&srv, tok.as_deref(), raw_tool, tc.arguments.clone())
                                            .await
                                            .unwrap_or_else(|e| format!("MCP error: {e}")),
                                        Err(e) => e,
                                    };
                                    tool_summary_lines.push(tools::wrap_untrusted_tool_output(
                                        raw_tool,
                                        Some(srv_id),
                                        &out_text,
                                    ));
                                }
                            }
                            tools::ToolDecision::RequireApproval { reason: _ } => {
                                let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
                                let appr_id = format!("appr-{seq}");
                                let summary = if tc.name == "save_vault" {
                                    let title = tc.arguments.get("title").and_then(|v| v.as_str()).unwrap_or("Note");
                                    let bucket = tc.arguments.get("bucket").and_then(|v| v.as_str()).unwrap_or("inbox");
                                    format!("Save note '{title}' into {bucket}")
                                } else {
                                    format!("Run mutating action '{}'", tc.name)
                                };
                                let pending = tools::PendingToolApproval {
                                    id: appr_id.clone(),
                                    conversation_id: conversation_id.clone(),
                                    tool_name: tc.name.clone(),
                                    server_id: spec.server_id.clone(),
                                    summary,
                                    arguments_json: serde_json::to_string_pretty(&tc.arguments).unwrap_or_default(),
                                    tainted: turn_tainted,
                                    created_at: now_unix(),
                                };
                                if let Ok(mut g) = state.pending_approvals.lock() {
                                    g.insert(appr_id, pending.clone());
                                }
                                let _ = app.emit("saku://tool-approval", pending);
                                tool_summary_lines.push(format!(
                                    "Tool '{}' requires explicit user approval in SAKU UI and has NOT executed yet. Explain what was queued and continue.",
                                    tc.name
                                ));
                            }
                            tools::ToolDecision::Blocked { reason } => {
                                tool_summary_lines.push(format!("Blocked '{}': {reason}", tc.name));
                            }
                        }
                    }
                    extra_msgs.push((
                        "assistant".into(),
                        if outcome.text.trim().is_empty() {
                            "[Requested local/web tool lookup]".into()
                        } else {
                            outcome.text
                        },
                    ));
                    extra_msgs.push((
                        "user".into(),
                        format!(
                            "{}\n\n<voice_anchor>{}</voice_anchor>",
                            tool_summary_lines.join("\n\n"),
                            llm::voice_anchor_for(&routed_avatar)
                        ),
                    ));
                }
            }
        }
    };

    match completion_res {
        Ok(raw_reply_text) => {
            if effective_provider == "local" {
                state.local_runtime.touch();
            }
            let (reply_text, pending_saves) = if allow_writes {
                extract_vault_save_blocks(&raw_reply_text)
            } else {
                (raw_reply_text, Vec::new())
            };

            let mut vault_actions: Vec<VaultActionRecord> = Vec::new();
            for (bucket, title, body) in pending_saves {
                if turn_tainted {
                    let seq = DROP_SEQ.fetch_add(1, Ordering::Relaxed);
                    let appr_id = format!("appr-{seq}");
                    let pending = tools::PendingToolApproval {
                        id: appr_id.clone(),
                        conversation_id: conversation_id.clone(),
                        tool_name: "save_vault".into(),
                        server_id: None,
                        summary: format!("Save note '{title}' into {bucket}"),
                        arguments_json: serde_json::json!({
                            "bucket": bucket,
                            "title": title,
                            "content": body
                        })
                        .to_string(),
                        tainted: true,
                        created_at: now_unix(),
                    };
                    if let Ok(mut g) = state.pending_approvals.lock() {
                        g.insert(appr_id, pending.clone());
                    }
                    let _ = app.emit("saku://tool-approval", pending);
                    continue;
                }
                if let Ok(rec) = execute_vault_write(
                    &app,
                    &state,
                    &conversation_id,
                    &routing.ollama_url,
                    &bucket,
                    &title,
                    &body,
                )
                .await
                {
                    vault_actions.push(rec);
                }
            }

            let saved = state.with_db(|conn| {
                if tools::allow_auto_playbook_write(turn_tainted) {
                    let applied_ids: Vec<String> = playbook_rules.iter().map(|r| r.id.clone()).collect();
                    let _ = save_last_applied_rules(conn, &routed_avatar, &applied_ids);
                    let updated_growth = record_agent_interaction(conn, &routed_avatar, clean_prompt)?;
                    let _ = sync_growth_markdown(&state.vault_path, &updated_growth);
                }
                append_message_full(
                    conn,
                    &conversation_id,
                    "assistant",
                    &reply_text,
                    &citations,
                    &effective_behavior.mode,
                    Some(&routed_avatar),
                    route_reason.as_deref(),
                    &collab_turns,
                    &vault_actions,
                )
            })?;
            let _ = app.emit(
                "saku://chat-stream",
                StreamEventPayload {
                    conversation_id,
                    state: "done".into(),
                    citations: Some(citations),
                    ..Default::default()
                },
            );
            Ok(saved)
        }
        Err(err) => {
            let _ = app.emit(
                "saku://chat-stream",
                StreamEventPayload {
                    conversation_id,
                    state: "error".into(),
                    error: Some(err.clone()),
                    ..Default::default()
                },
            );
            Err(err)
        }
    }
}

