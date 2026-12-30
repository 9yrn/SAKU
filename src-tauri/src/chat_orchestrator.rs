use crate::db::{
    append_message, append_message_full, get_agent_growth, get_json_or_default, get_messages,
    normalize_avatar_id, now_unix, record_agent_interaction, BehaviorConfig, ChatMessage,
    Citation, CollaborationTurn, RoutingConfig, SharedNote, VaultActionRecord,
};
use crate::learning::{
    classify_task_plan, compute_tiered_context_budget, get_top_playbook_rules,
    record_execution_lesson, retrieve_similar_exemplars, save_last_applied_rules, ContextTier,
};
use crate::llm::{
    self, run_llm_completion_with_learning, run_llm_turn_with_options, LlmPromptOptions,
    StreamEventPayload,
};
use crate::vault::{
    classify_task_agent, detect_full_handoff_target, extract_agent_delegation_tags,
    extract_vault_save_blocks, plan_friend_delegations, sync_growth_markdown, DelegationKind,
};
use crate::vault_auth::should_shield_ai_vault;
use crate::{
    execute_vault_write, mcp, search, secrets, tools, web, AppState, ContextScope, DROP_SEQ,
};
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::collections::HashSet;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, State};

const MAX_DELEGATE_DEPTH: u8 = 2;
const MAX_TOTAL_DELEGATES: usize = 4;

fn build_user_fact_card(
    user_name: Option<&str>,
    user_location: Option<&str>,
    os_tz: Option<&str>,
) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(n) = user_name.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("Name: {n}"));
    }
    if let Some(l) = user_location.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("Location: {l}"));
    }
    if let Some(tz) = os_tz.map(str::trim).filter(|s| !s.is_empty()) {
        parts.push(format!("Timezone: {tz}"));
    }
    if parts.is_empty() {
        None
    } else {
        let joined = parts.join(" | ");
        Some(joined.chars().take(140).collect())
    }
}

fn resolve_delegate_model(
    routing: &RoutingConfig,
    provider: &str,
    active_model: &str,
) -> (String, &'static str) {
    let (candidate, effort) =
        crate::subscription_cli::select_delegate_model_and_effort(provider, active_model);
    if provider == "gemini" {
        let list = routing.provider_models.get("gemini");
        let pick = match list {
            Some(models) if !models.is_empty() => {
                if models.iter().any(|m| m == &candidate) {
                    candidate
                } else if models.iter().any(|m| m == "gemini-4-hydrogen-low") {
                    "gemini-4-hydrogen-low".to_string()
                } else {
                    active_model.to_string()
                }
            }
            _ => candidate,
        };
        return (pick, effort);
    }
    (candidate, effort)
}

#[allow(clippy::too_many_arguments)]
async fn run_delegate_batch(
    app: &AppHandle,
    state: &State<'_, AppState>,
    conversation_id: &str,
    routing: &RoutingConfig,
    base_behavior: &BehaviorConfig,
    effective_provider: &str,
    active_model: &str,
    citations: &[Citation],
    shared_notes: &[SharedNote],
    user_profile: Option<&str>,
    initial_from: &str,
    initial_tasks: Vec<(String, String)>,
    visited: &mut HashSet<String>,
    collab_turns: &mut Vec<CollaborationTurn>,
) {
    let (delegate_model, delegate_effort) =
        resolve_delegate_model(routing, effective_provider, active_model);
    let mut wave: Vec<(String, String, String, u8)> = Vec::new();
    for (target, task) in initial_tasks {
        let norm_target = normalize_avatar_id(&target).to_string();
        if collab_turns.len() + wave.len() >= MAX_TOTAL_DELEGATES {
            break;
        }
        if visited.insert(norm_target.clone()) {
            wave.push((initial_from.to_string(), norm_target, task, 0));
        }
    }

    while !wave.is_empty() && collab_turns.len() < MAX_TOTAL_DELEGATES {
        let current_wave = std::mem::take(&mut wave);
        let mut futs = FuturesUnordered::new();

        for (from_id, delegate_id, subtask, depth) in current_wave {
            let start_turn = CollaborationTurn {
                from_avatar: from_id.clone(),
                to_avatar: delegate_id.clone(),
                request: subtask.clone(),
                response: String::new(),
                depth,
                handoff: false,
            };
            let _ = app.emit(
                "saku://chat-stream",
                StreamEventPayload {
                    conversation_id: conversation_id.to_string(),
                    state: "collab_start".into(),
                    collab_turn: Some(start_turn),
                    ..Default::default()
                },
            );

            let delegate_growth = state
                .with_db(|conn| get_agent_growth(conn, &delegate_id))
                .ok();
            let mut delegate_behavior = base_behavior.clone();
            delegate_behavior.avatar_id = delegate_id.clone();
            delegate_behavior.reasoning_effort = delegate_effort.to_string();
            if llm::is_builtin_catalog_personality_prompt(&delegate_behavior.personality_prompt) {
                delegate_behavior.personality_prompt.clear();
            }
            delegate_behavior.max_tokens_override = Some(320);

            let sub_cites: Vec<Citation> =
                search::compress_citations_for_query(&subtask, &citations[..citations.len().min(3)], 360);
            let delegate_history = vec![ChatMessage {
                id: 0,
                conversation_id: conversation_id.to_string(),
                role: "user".into(),
                content: subtask.clone(),
                citations: vec![],
                created_at: now_unix(),
                agent_id: None,
                route_reason: None,
                collab_turns: vec![],
                vault_actions: vec![],
            }];
            let remaining_hops = MAX_DELEGATE_DEPTH.saturating_sub(depth + 1);
            let squad_proto =
                llm::build_squad_protocol_block(&delegate_id, remaining_hops > 0, remaining_hops);
            let model_for_del = delegate_model.clone();
            let conv_owned = conversation_id.to_string();
            let prov_owned = effective_provider.to_string();
            let user_prof_owned = user_profile.map(str::to_string);

            futs.push(async move {
                let opts = LlmPromptOptions {
                    compact_persona: true,
                    user_profile: user_prof_owned.as_deref(),
                    squad_protocol: if squad_proto.is_empty() {
                        None
                    } else {
                        Some(squad_proto.as_str())
                    },
                    task_strategy: None,
                    suppress_tag_prefix: false,
                };
                let res = run_llm_turn_with_options(
                    app,
                    &conv_owned,
                    routing,
                    &delegate_behavior,
                    &delegate_history,
                    &sub_cites,
                    Some(&prov_owned),
                    Some(&model_for_del),
                    shared_notes,
                    delegate_growth.as_ref(),
                    false,
                    &[],
                    false,
                    &[],
                    &[],
                    360,
                    2,
                    &[],
                    &[],
                    &opts,
                )
                .await;
                (from_id, delegate_id, subtask, depth, res)
            });
        }

        while let Some((from_id, delegate_id, subtask, depth, delegate_res)) = futs.next().await {
            if let Ok(outcome) = delegate_res {
                let (clean_reply, nested_tags) =
                    extract_agent_delegation_tags(&outcome.text, &delegate_id);
                if let Ok(g) =
                    state.with_db(|conn| record_agent_interaction(conn, &delegate_id, &subtask))
                {
                    let _ = sync_growth_markdown(&state.vault_path, &g);
                }
                let final_resp = if clean_reply.is_empty() && !nested_tags.is_empty() {
                    format!(
                        "Tagging {} to assist.",
                        nested_tags
                            .iter()
                            .map(|d| d.target.as_str())
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                } else {
                    clean_reply
                };
                let turn = CollaborationTurn {
                    from_avatar: from_id,
                    to_avatar: delegate_id.clone(),
                    request: subtask,
                    response: final_resp,
                    depth,
                    handoff: false,
                };
                let _ = app.emit(
                    "saku://chat-stream",
                    StreamEventPayload {
                        conversation_id: conversation_id.to_string(),
                        state: "collab".into(),
                        collab_turn: Some(turn.clone()),
                        ..Default::default()
                    },
                );
                collab_turns.push(turn);

                if depth + 1 < MAX_DELEGATE_DEPTH {
                    for d in nested_tags {
                        if collab_turns.len() + wave.len() >= MAX_TOTAL_DELEGATES {
                            break;
                        }
                        if visited.insert(d.target.clone()) {
                            wave.push((delegate_id.clone(), d.target, d.task, depth + 1));
                        }
                    }
                }
            }
        }
    }
}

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
    let (mut routed_avatar, mut route_reason) = if auto_route == Some(true) {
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

    let (mut routing, effective_provider, active_model, growth, ui_prefs_json) =
        state.with_db(|conn| {
            let routing: RoutingConfig = get_json_or_default(conn, "routing")?;
            let eff_provider = provider_override
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(routing.default_provider.as_str())
                .to_string();
            let active_model =
                routing.resolve_active_model(&eff_provider, model_override.as_deref());
            let growth = get_agent_growth(conn, &routed_avatar)?;
            let ui_prefs: serde_json::Value = get_json_or_default(conn, "ui_prefs")?;
            append_message(
                conn,
                &conversation_id,
                "user",
                clean_prompt,
                &[],
                &effective_behavior.mode,
            )?;
            Ok((routing, eff_provider, active_model, growth, ui_prefs))
        })?;
    if effective_provider == "local" {
        routing.local_url = state.local_runtime.ensure_running(&active_model).await?;
    }

    let (detected_city, detected_tz) = web::detect_os_location_and_timezone();
    let pref_tz = ui_prefs_json
        .get("user_profile")
        .and_then(|p| p.get("timezone"))
        .and_then(|v| v.as_str())
        .map(web::parse_iana_timezone);
    let os_city = detected_city.or_else(|| pref_tz.as_ref().and_then(|p| p.0.clone()));
    let os_tz = detected_tz.or_else(|| pref_tz.and_then(|p| p.1));
    let pref_name = ui_prefs_json
        .get("user_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let pref_loc = ui_prefs_json
        .get("user_profile")
        .and_then(|p| p.get("location"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let effective_location = pref_loc.or(os_city.as_deref());
    let user_fact_card = build_user_fact_card(pref_name, effective_location, os_tz.as_deref());

    let eff_web_mode = web_mode.as_deref().unwrap_or("auto");
    let has_explicit_scope = context_scope.as_ref().is_some_and(|s| {
        s.doc_ids.as_ref().is_some_and(|d| !d.is_empty())
            || s.folders.as_ref().is_some_and(|f| !f.is_empty())
            || !s.shared_notes.is_empty()
    });
    let web_intent =
        web::detect_web_intent_with_location(clean_prompt, eff_web_mode, effective_location);
    let allow_auto_handoffs = autonomous_handoffs.unwrap_or(false);

    let mut collab_turns: Vec<CollaborationTurn> = Vec::new();
    let mut visited_agents: HashSet<String> = HashSet::new();
    visited_agents.insert(routed_avatar.clone());

    // Explicit full-ownership handoff (e.g. "let Nori handle this")
    if let Some(handoff_target) = detect_full_handoff_target(&routed_avatar, clean_prompt) {
        let prev = routed_avatar.clone();
        let handoff_turn = CollaborationTurn {
            from_avatar: prev,
            to_avatar: handoff_target.clone(),
            request: clean_prompt.to_string(),
            response: format!("Handed off directly to {}.", handoff_target),
            depth: 0,
            handoff: true,
        };
        let _ = app.emit(
            "saku://chat-stream",
            StreamEventPayload {
                conversation_id: conversation_id.clone(),
                state: "collab_start".into(),
                collab_turn: Some(handoff_turn.clone()),
                ..Default::default()
            },
        );
        routed_avatar = handoff_target.clone();
        route_reason = Some("Direct handoff".into());
        effective_behavior.avatar_id = handoff_target.clone();
        if llm::is_builtin_catalog_personality_prompt(&effective_behavior.personality_prompt) {
            effective_behavior.personality_prompt.clear();
        }
        visited_agents.insert(handoff_target);
        let _ = app.emit(
            "saku://chat-stream",
            StreamEventPayload {
                conversation_id: conversation_id.clone(),
                state: "collab".into(),
                collab_turn: Some(handoff_turn.clone()),
                ..Default::default()
            },
        );
        collab_turns.push(handoff_turn);
    }

    let mcp_servers_cached = state
        .with_db(mcp::list_mcp_servers_from_db)
        .unwrap_or_default();
    let mcp_tool_specs = tools::mcp_tools_to_specs(&mcp_servers_cached);
    let handoff_plan = plan_friend_delegations(&routed_avatar, clean_prompt, allow_auto_handoffs);
    let task_plan = classify_task_plan(
        clean_prompt,
        &web_intent,
        has_explicit_scope,
        !handoff_plan.is_empty(),
        verify_pass == Some(true),
        !mcp_tool_specs.is_empty(),
    );
    let tier = task_plan.context_tier;
    let budget = compute_tiered_context_budget(&effective_provider, &active_model, tier);
    let skip_vault_search = budget.max_chunks == 0;
    let want_web = !matches!(web_intent, web::WebIntent::None);

    // Ensure complex deliverables/research never truncate under terse directness defaults
    if effective_behavior.max_tokens_override.is_none()
        && llm::derived_max_tokens(&effective_behavior) < task_plan.min_max_tokens
    {
        effective_behavior.max_tokens_override = Some(task_plan.min_max_tokens);
    }
    // Scale reasoning effort upward for complex tasks without downgrading explicit user high effort
    if !effective_behavior.reasoning_effort.eq_ignore_ascii_case("high") {
        effective_behavior.reasoning_effort = task_plan.effort.as_str().to_string();
    }

    if auto_route == Some(true) || collab_turns.iter().any(|t| t.handoff) {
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

    if !skip_vault_search {
        let _ = app.emit(
            "saku://chat-stream",
            StreamEventPayload {
                conversation_id: conversation_id.clone(),
                state: "retrieving".into(),
                ..Default::default()
            },
        );
    }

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

    let has_ollama_chunks = if skip_vault_search {
        false
    } else {
        state.with_db(|conn| Ok(search::db_has_ollama_embeddings(conn)))?
    };

    let (local_embed_res, web_citations) = if skip_vault_search && !want_web {
        ((Vec::new(), "local-hash".to_string()), Vec::new())
    } else {
        tokio::join!(
            async {
                if skip_vault_search {
                    (Vec::new(), "local-hash".to_string())
                } else {
                    search::embed_query_for_db(
                        has_ollama_chunks,
                        clean_prompt,
                        Some(&routing.ollama_url),
                    )
                    .await
                }
            },
            async {
                if want_web {
                    web::gather_web_citations_with_location(
                        clean_prompt,
                        eff_web_mode,
                        None,
                        effective_location,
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

    let shield_vault = if skip_vault_search {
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

    let (citations, history, playbook_rules, exemplars) = state.with_db(|conn| {
        let mut citations = if skip_vault_search {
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
        let playbook_rules = if budget.max_playbook_rules > 0 {
            get_top_playbook_rules(conn, &routed_avatar, budget.max_playbook_rules)?
        } else {
            Vec::new()
        };
        let exemplars = if budget.max_exemplars > 0 {
            retrieve_similar_exemplars(conn, &routed_avatar, clean_prompt, budget.max_exemplars)?
        } else {
            Vec::new()
        };
        Ok((citations, compact_history, playbook_rules, exemplars))
    })?;

    // Keep full UI citation snippets, pass query-dense compressed snippets to the LLM for fast prefill.
    let prompt_citations = if budget.max_snippet_chars > 0 {
        search::compress_citations_for_query(clean_prompt, &citations, budget.max_snippet_chars)
    } else {
        citations.clone()
    };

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
    let effective_profile_ref = if budget.include_user_fact_card {
        user_fact_card.as_deref()
    } else {
        None
    };

    if !handoff_plan.is_empty() {
        run_delegate_batch(
            &app,
            &state,
            &conversation_id,
            &routing,
            &effective_behavior,
            &effective_provider,
            &active_model,
            &prompt_citations,
            shared_notes,
            effective_profile_ref,
            &routed_avatar,
            handoff_plan,
            &mut visited_agents,
            &mut collab_turns,
        )
        .await;
    }

    let allow_writes = allow_vault_writes.unwrap_or(false);
    let mut turn_tainted = initial_web_tainted;
    let mut recovered_from_tool_failure = false;
    let completion_res = if verify_pass == Some(true) {
        let draft = run_llm_completion_with_learning(
            &app,
            &conversation_id,
            &routing,
            &effective_behavior,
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
        let is_sub = crate::subscription_cli::is_subscription_provider(&effective_provider);
        let max_hops = task_plan.max_tool_hops;
        let mut available_tools = if max_hops == 0 {
            Vec::new()
        } else {
            tools::builtin_tool_specs(eff_web_mode != "off", allow_writes)
        };
        if max_hops > 0 {
            available_tools.extend(mcp_tool_specs.clone());
        }
        let allow_mid_turn_tags = tier != ContextTier::Instant
            && collab_turns.len() < MAX_TOTAL_DELEGATES;
        let squad_proto =
            llm::build_squad_protocol_block(&routed_avatar, allow_mid_turn_tags, MAX_DELEGATE_DEPTH);
        // Ponytail fast-path: use the fastest benchmarked tier for Casual/MicroFact utility turns;
        // preserve the user's exact chosen model for FocusedVault / DeepSynthesis / ToolWorkflow replies.
        let (lead_model_owned, lead_effort_override) =
            if matches!(tier, ContextTier::Instant | ContextTier::MicroFact)
                && collab_turns.is_empty()
                && task_plan.category != crate::learning::TaskCategory::ToolWorkflow
            {
                let (m, eff) = resolve_delegate_model(&routing, &effective_provider, &active_model);
                (Some(m), Some(eff))
            } else {
                (model_override.clone(), None)
            };
        let mut extra_msgs: Vec<(String, String)> = Vec::new();
        let mut hop = 0usize;
        let mut used_mid_turn_delegation = false;
        let mut dead_ends = tools::DeadEndTracker::new();
        let mut saw_tool_failure = false;
        let mut surrender_retries = 0usize;
        loop {
            let hop_tools: &[tools::ToolSpec] =
                if tools::run_bounded_tool_loop_check_limit(hop, max_hops) {
                    &available_tools
                } else {
                    &[]
                };
            if let Some(eff) = lead_effort_override {
                if !saw_tool_failure {
                    effective_behavior.reasoning_effort = eff.to_string();
                }
            }
            let lead_opts = LlmPromptOptions {
                compact_persona: budget.compact_persona,
                user_profile: effective_profile_ref,
                squad_protocol: if !used_mid_turn_delegation && !squad_proto.is_empty() {
                    Some(squad_proto.as_str())
                } else {
                    None
                },
                task_strategy: if task_plan.strategy_block.is_empty() {
                    None
                } else {
                    Some(task_plan.strategy_block.as_str())
                },
                suppress_tag_prefix: (allow_mid_turn_tags && !used_mid_turn_delegation)
                    || (is_sub && !hop_tools.is_empty()),
            };
            let turn_res = run_llm_turn_with_options(
                &app,
                &conversation_id,
                &routing,
                &effective_behavior,
                &history,
                &prompt_citations,
                Some(&effective_provider),
                lead_model_owned.as_deref(),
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
                &lead_opts,
            )
            .await;

            match turn_res {
                Err(e) => break Err(e),
                Ok(outcome) => {
                    // Check for live mid-turn [[TAG:...]] or [[HANDOFF:...]] directives
                    if allow_mid_turn_tags && !used_mid_turn_delegation {
                        let (cleaned, directives) =
                            extract_agent_delegation_tags(&outcome.text, &routed_avatar);
                        if !directives.is_empty() {
                            used_mid_turn_delegation = true;
                            if let Some(ho) =
                                directives.iter().find(|d| d.kind == DelegationKind::Handoff)
                            {
                                let prev = routed_avatar.clone();
                                let ho_turn = CollaborationTurn {
                                    from_avatar: prev,
                                    to_avatar: ho.target.clone(),
                                    request: ho.task.clone(),
                                    response: format!("Handed off to {}.", ho.target),
                                    depth: 0,
                                    handoff: true,
                                };
                                let _ = app.emit(
                                    "saku://chat-stream",
                                    StreamEventPayload {
                                        conversation_id: conversation_id.clone(),
                                        state: "collab_start".into(),
                                        collab_turn: Some(ho_turn.clone()),
                                        ..Default::default()
                                    },
                                );
                                routed_avatar = ho.target.clone();
                                effective_behavior.avatar_id = ho.target.clone();
                                if llm::is_builtin_catalog_personality_prompt(
                                    &effective_behavior.personality_prompt,
                                ) {
                                    effective_behavior.personality_prompt.clear();
                                }
                                let _ = app.emit(
                                    "saku://chat-stream",
                                    StreamEventPayload {
                                        conversation_id: conversation_id.clone(),
                                        state: "assigned".into(),
                                        agent_id: Some(routed_avatar.clone()),
                                        route_reason: Some("Agent handoff".into()),
                                        ..Default::default()
                                    },
                                );
                                let _ = app.emit(
                                    "saku://chat-stream",
                                    StreamEventPayload {
                                        conversation_id: conversation_id.clone(),
                                        state: "collab".into(),
                                        collab_turn: Some(ho_turn.clone()),
                                        ..Default::default()
                                    },
                                );
                                collab_turns.push(ho_turn);
                                continue;
                            }

                            let tag_tasks: Vec<(String, String)> = directives
                                .into_iter()
                                .filter(|d| !visited_agents.contains(&d.target))
                                .map(|d| (d.target, d.task))
                                .collect();
                            if !tag_tasks.is_empty() {
                                run_delegate_batch(
                                    &app,
                                    &state,
                                    &conversation_id,
                                    &routing,
                                    &effective_behavior,
                                    &effective_provider,
                                    &active_model,
                                    &prompt_citations,
                                    shared_notes,
                                    effective_profile_ref,
                                    &routed_avatar,
                                    tag_tasks,
                                    &mut visited_agents,
                                    &mut collab_turns,
                                )
                                .await;
                                continue;
                            }
                            if !cleaned.is_empty() {
                                break Ok(cleaned);
                            }
                        }
                    }

                    if outcome.tool_calls.is_empty()
                        || !tools::run_bounded_tool_loop_check_limit(hop, max_hops)
                    {
                        let (cleaned_final, _) =
                            extract_agent_delegation_tags(&outcome.text, &routed_avatar);
                        // 1-shot output guardrail: block premature surrender if recovery tools & hop budget remain
                        if surrender_retries == 0
                            && !available_tools.is_empty()
                            && tools::run_bounded_tool_loop_check_limit(hop, max_hops)
                            && tools::is_premature_tool_surrender(&cleaned_final)
                        {
                            surrender_retries += 1;
                            hop += 1;
                            saw_tool_failure = true;
                            effective_behavior.reasoning_effort = "high".into();
                            extra_msgs.push(("assistant".into(), cleaned_final));
                            extra_msgs.push((
                                "user".into(),
                                format!(
                                    "<tool_recovery>\nDo not surrender yet—you still have tool hops remaining. Pivot immediately to an alternative tool (`fetch_url`, `take_snapshot`, `web_search`, `search_vault`, or a broader DOM selector) to retrieve the actual content before answering.\n</tool_recovery>\n<voice_anchor>{}</voice_anchor>",
                                    llm::voice_anchor_for(&routed_avatar)
                                ),
                            ));
                            continue;
                        }
                        if saw_tool_failure && !tools::is_premature_tool_surrender(&cleaned_final) && !cleaned_final.trim().is_empty() {
                            recovered_from_tool_failure = true;
                        }
                        let final_text = if cleaned_final.trim().is_empty() {
                            "I ran the requested checks but did not generate a final summary. Please try rephrasing your question.".to_string()
                        } else {
                            cleaned_final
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
                        if let Some(loop_block) = dead_ends.check_before_call(&tc.name, &tc.arguments) {
                            saw_tool_failure = true;
                            effective_behavior.reasoning_effort = "high".into();
                            tool_summary_lines.push(format!("<tool_recovery>\n{loop_block}\n</tool_recovery>"));
                            continue;
                        }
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
                                    let (formatted, failed) = tools::format_tool_output_with_recovery(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "No matching vault notes found." } else { &text },
                                    );
                                    dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
                                    if failed {
                                        saw_tool_failure = true;
                                        effective_behavior.reasoning_effort = "high".into();
                                    }
                                    tool_summary_lines.push(formatted);
                                } else if tc.name == "web_search" {
                                    turn_tainted = true;
                                    let q = tc
                                        .arguments
                                        .get("query")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(clean_prompt);
                                    let w_hits = web::gather_web_citations_with_location(
                                        q,
                                        "on",
                                        None,
                                        effective_location,
                                    )
                                    .await;
                                    let text = w_hits
                                        .iter()
                                        .map(|c| format!("{} [{}]: {}", c.doc_title, c.path_or_ref, c.snippet))
                                        .collect::<Vec<_>>()
                                        .join("\n---\n");
                                    let (formatted, failed) = tools::format_tool_output_with_recovery(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "No live web results found." } else { &text },
                                    );
                                    dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
                                    if failed {
                                        saw_tool_failure = true;
                                        effective_behavior.reasoning_effort = "high".into();
                                    }
                                    tool_summary_lines.push(formatted);
                                } else if tc.name == "fetch_url" {
                                    turn_tainted = true;
                                    let u = tc.arguments.get("url").and_then(|v| v.as_str()).unwrap_or("");
                                    let w_hits = web::gather_web_citations_with_location(
                                        u,
                                        "on",
                                        None,
                                        effective_location,
                                    )
                                    .await;
                                    let text = w_hits
                                        .iter()
                                        .map(|c| format!("{} [{}]: {}", c.doc_title, c.path_or_ref, c.snippet))
                                        .collect::<Vec<_>>()
                                        .join("\n---\n");
                                    let (formatted, failed) = tools::format_tool_output_with_recovery(
                                        &tc.name,
                                        None,
                                        if text.is_empty() { "Could not read that URL." } else { &text },
                                    );
                                    dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
                                    if failed {
                                        saw_tool_failure = true;
                                        effective_behavior.reasoning_effort = "high".into();
                                    }
                                    tool_summary_lines.push(formatted);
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
                                    let (formatted, failed) = tools::format_tool_output_with_recovery(
                                        raw_tool,
                                        Some(srv_id),
                                        &out_text,
                                    );
                                    dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
                                    if failed {
                                        saw_tool_failure = true;
                                        effective_behavior.reasoning_effort = "high".into();
                                    }
                                    tool_summary_lines.push(formatted);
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
                                let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
                                if let Ok(mut g) = state.pending_approvals.lock() {
                                    g.insert(appr_id.clone(), pending.clone());
                                }
                                if let Ok(mut w) = state.pending_approval_waiters.lock() {
                                    w.insert(appr_id.clone(), tx);
                                }
                                let _ = app.emit("saku://tool-approval", pending);
                                match tokio::time::timeout(std::time::Duration::from_secs(180), rx).await {
                                    Ok(Ok(Ok(out_text))) => {
                                        let (raw_tool, srv_id) = tools::parse_mcp_namespaced_tool(&tc.name)
                                            .map(|(s, t)| (t, Some(s)))
                                            .unwrap_or((tc.name.as_str(), spec.server_id.as_deref()));
                                        if srv_id.is_some() {
                                            turn_tainted = true;
                                        }
                                        let (formatted, failed) = tools::format_tool_output_with_recovery(
                                            raw_tool,
                                            srv_id,
                                            &out_text,
                                        );
                                        dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
                                        if failed {
                                            saw_tool_failure = true;
                                            effective_behavior.reasoning_effort = "high".into();
                                        }
                                        tool_summary_lines.push(formatted);
                                    }
                                    Ok(Ok(Err(reason))) => {
                                        tool_summary_lines.push(format!(
                                            "Tool '{}' was denied or failed: {reason}",
                                            tc.name
                                        ));
                                    }
                                    Ok(Err(_)) | Err(_) => {
                                        if let Ok(mut g) = state.pending_approvals.lock() {
                                            g.remove(&appr_id);
                                        }
                                        if let Ok(mut w) = state.pending_approval_waiters.lock() {
                                            w.remove(&appr_id);
                                        }
                                        tool_summary_lines.push(format!(
                                            "Approval for '{}' timed out; the tool did not run.",
                                            tc.name
                                        ));
                                    }
                                }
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
                    if recovered_from_tool_failure {
                        let _ = record_execution_lesson(
                            conn,
                            &routed_avatar,
                            "tool_recovery",
                            "When a primary search or lookup returns empty, broaden keywords or pivot to a secondary tool before answering.",
                        );
                    }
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

