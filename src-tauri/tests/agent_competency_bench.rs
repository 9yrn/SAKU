use saku_lib::db::{BehaviorConfig, ChatMessage, Citation};
use saku_lib::learning::{
    classify_context_tier, classify_task_plan, compute_tiered_context_budget,
    get_top_playbook_rules, record_feedback, retrieve_similar_exemplars, score_voice_fidelity,
    ContextTier,
};
use saku_lib::llm::{
    attach_turn_context_to_history_for_agent, build_squad_protocol_block,
    compile_prompt_parts_with_options, voice_anchor_for, LlmPromptOptions,
};
use saku_lib::subscription_cli::{stream_subscription_cli_with_bin, verify_subscription_provider};
use saku_lib::tools::{
    build_prompt_tool_protocol_all, builtin_tool_specs, extract_prompt_tool_calls,
    format_tool_output_with_recovery, is_premature_tool_surrender,
    run_bounded_tool_loop_check_limit, DeadEndTracker, ToolSpec,
};
use saku_lib::vault::{classify_task_agent, extract_agent_delegation_tags};
use saku_lib::web::WebIntent;
use serde_json::json;
use std::time::Instant;

fn make_cite(id: &str, title: &str, heading: &str, snippet: &str) -> Citation {
    Citation {
        citation_id: id.into(),
        doc_id: 1,
        doc_title: title.into(),
        path_or_ref: format!("03-knowledge/{title}.md"),
        source_kind: if id.starts_with('W') { "web" } else { "note" }.into(),
        heading: heading.into(),
        start_line: 1,
        end_line: 12,
        snippet: snippet.into(),
        score: 0.92,
        updated_at: 1_700_000_000,
    }
}

fn make_user_msg(content: &str) -> ChatMessage {
    ChatMessage {
        id: 1,
        conversation_id: "bench-conv".into(),
        role: "user".into(),
        content: content.into(),
        citations: vec![],
        created_at: 1_700_000_000,
        agent_id: None,
        route_reason: None,
        collab_turns: vec![],
        vault_actions: vec![],
    }
}

fn has_ai_slop(text: &str) -> bool {
    let low = text.to_ascii_lowercase();
    [
        "certainly!",
        "i'd be happy to",
        "i would be happy to",
        "here is a comprehensive",
        "as an ai",
        "delve into",
        "tapestry",
        "game-changer",
        "seamless",
        "elevate your",
        "unlock the",
    ]
    .iter()
    .any(|s| low.contains(s))
}

fn has_markdown_table(text: &str) -> bool {
    text.lines().any(|line| {
        let t = line.trim();
        t.starts_with('|') && t.contains("---") && t.matches('|').count() >= 3
    })
}

async fn run_single_live_turn(
    model: &str,
    avatar_id: &str,
    prompt: &str,
    citations: &[Citation],
    tools: &[ToolSpec],
    squad_proto: Option<&str>,
    playbook_rules: &[saku_lib::learning::PlaybookRule],
    exemplars: &[saku_lib::learning::SavedExemplar],
    effort: &str,
    extra_messages: &[(String, String)],
) -> Result<(String, Vec<saku_lib::tools::ToolCallRequest>), String> {
    let mut behavior = BehaviorConfig::default();
    behavior.avatar_id = avatar_id.into();
    behavior.reasoning_effort = effort.into();
    behavior.personality_prompt.clear();
    match avatar_id {
        "nori" => {
            behavior.mode = "deep".into();
            behavior.directness = 30;
            behavior.rigor = 95;
        }
        "mika" => {
            behavior.mode = "brief".into();
            behavior.directness = 86;
            behavior.proactivity = 88;
            behavior.rigor = 82;
        }
        "ren" => {
            behavior.mode = "think".into();
            behavior.directness = 32;
            behavior.rigor = 35;
        }
        "kumo" => {
            behavior.mode = "ghost".into();
            behavior.directness = 96;
            behavior.proactivity = 15;
            behavior.rigor = 75;
        }
        _ => {
            behavior.mode = "think".into();
            behavior.directness = 48;
            behavior.proactivity = 65;
            behavior.rigor = 65;
        }
    }

    let has_mcp = tools.iter().any(|t| t.server_id.is_some());
    let task_plan = classify_task_plan(
        prompt,
        &WebIntent::None,
        !citations.is_empty(),
        squad_proto.is_some(),
        false,
        has_mcp,
    );
    let opts = LlmPromptOptions {
        compact_persona: false,
        user_profile: Some("Name: Alex | Location: Colombo | Timezone: Asia/Colombo"),
        squad_protocol: squad_proto,
        task_strategy: if task_plan.strategy_block.is_empty() {
            None
        } else {
            Some(task_plan.strategy_block.as_str())
        },
        suppress_tag_prefix: false,
    };
    let (static_prefix, dynamic_context) = compile_prompt_parts_with_options(
        &behavior,
        citations,
        &[],
        None,
        false,
        &[],
        playbook_rules,
        exemplars,
        1100,
        4,
        &opts,
    );
    let tool_proto = build_prompt_tool_protocol_all(tools);
    let effective_static = if tool_proto.is_empty() {
        static_prefix
    } else {
        format!("{static_prefix}\n{tool_proto}")
    };
    let history = vec![make_user_msg(prompt)];
    let mut turn_msgs =
        attach_turn_context_to_history_for_agent(&history, &dynamic_context, Some(avatar_id));
    for (r, c) in extra_messages {
        turn_msgs.push((r.clone(), c.clone()));
    }
    let raw = stream_subscription_cli_with_bin(
        "gemini",
        None,
        model,
        &effective_static,
        &turn_msgs,
        effort,
        &mut |_| {},
    )
    .await?;
    if tool_proto.is_empty() {
        Ok((raw, Vec::new()))
    } else {
        Ok(extract_prompt_tool_calls(&raw))
    }
}

/// Deterministic fast benchmark (0 LLM cost, runs on every `cargo test`).
#[test]
fn deterministic_agent_routing_and_tier_eval() {
    let routing_cases: &[(&str, &str)] = &[
        ("Research WebAssembly vs Docker cold start latency and citations", "nori"),
        ("Compare SQLite FTS5 vs Tantivy with evidence table", "nori"),
        ("Create a launch readiness checklist with deadlines and owners", "mika"),
        ("Plan our Q4 roadmap milestones and action items", "mika"),
        ("Brainstorm 3 playful taglines and brand hooks for my app", "ren"),
        ("Write a vivid story pitch with fresh metaphors", "ren"),
        ("TL;DR in 2 bullets: just the command and port number", "kumo"),
        ("One line summary of the cache TTL", "kumo"),
        ("Explain what my dental insurance covers in plain terms", "saku"),
    ];
    let mut passed = 0usize;
    for (prompt, expected) in routing_cases {
        let (got, _) = classify_task_agent(prompt);
        if got == *expected {
            passed += 1;
        }
    }
    assert!(
        passed >= 8,
        "deterministic routing baseline must be >= 8/9, got {passed}/9"
    );

    assert_eq!(
        classify_context_tier("hey", &WebIntent::None, false, false, false),
        ContextTier::Instant
    );
    assert_eq!(
        classify_context_tier(
            "Research and compare WASI vs Docker with a table",
            &WebIntent::None,
            false,
            false,
            false
        ),
        ContextTier::DeepSynthesis
    );
    let instant =
        compute_tiered_context_budget("gemini", "gemini-helium-medium", ContextTier::Instant);
    assert_eq!(instant.max_chunks, 0);
}

/// Frozen, anti-cheating 6-task live competency benchmark across all 5 SAKU agents (0–100 score).
/// Uses novel ground-truth tokens so models cannot cheat from pretraining memory.
/// Run via:
/// `cargo test --manifest-path src-tauri/Cargo.toml --test agent_competency_bench live_agent_competency_benchmark -- --ignored --nocapture`
#[tokio::test]
#[ignore]
async fn live_agent_competency_benchmark() {
    let t0 = Instant::now();
    let (status, models) = verify_subscription_provider("gemini")
        .await
        .expect("signed-in agy CLI required for live benchmark");
    assert!(status.authenticated, "agy must be authenticated");
    let model = if models.iter().any(|m| m == "gemini-helium-low") {
        "gemini-helium-low".to_string()
    } else if models.iter().any(|m| m == "gemini-4-hydrogen-low") {
        "gemini-4-hydrogen-low".to_string()
    } else {
        models[0].clone()
    };
    println!("=== SAKU FROZEN LIVE BENCHMARK (model={model}) ===");

    let mut total_score = 0u32;

    // ------------------------------------------------------------------
    // TASK 1 (20 pts): Multi-Source Research on Subject A — Nori
    // Includes a live `search_vault` tool containing a crucial missing metric ("19.4 MB")
    // so Nori must actively investigate when a cited gap is fillable via tools!
    // ------------------------------------------------------------------
    let t1_cites = vec![
        make_cite(
            "S1",
            "wasm-edge-notes",
            "WASI 0.2 Benchmarks",
            "WebAssembly Component Model (WASI 0.2.4) cold starts average 1.7ms using linear memory capability sandboxing without a full Linux kernel namespace. Polyglot bindings use WIT interfaces.",
        ),
        make_cite(
            "W1",
            "docker-edge-report",
            "OCI Containers",
            "Docker OCI containers cold-start in 310ms via Linux cgroups/namespaces and offer a mature ecosystem covering native glibc binaries, databases, and legacy daemons.",
        ),
    ];
    let t1_tools = builtin_tool_specs(false, false); // exposes search_vault
    let t1_prompt = "Research WebAssembly Component Model (WASI 0.2.4) vs Docker containers for edge workloads. Compare cold-start latency, isolation model, memory footprint (check my vault if missing), and ecosystem maturity using the sources, and explicitly state what still remains unverified.";
    let t1_plan = classify_task_plan(t1_prompt, &WebIntent::None, true, false, false, false);
    let mut t1_extra: Vec<(String, String)> = Vec::new();
    let mut t1_hop = 0usize;
    let mut t1_searched_vault = false;
    let t1_ans;
    loop {
        let hop_tools: &[ToolSpec] = if run_bounded_tool_loop_check_limit(t1_hop, t1_plan.max_tool_hops) {
            &t1_tools
        } else {
            &[]
        };
        let (txt, calls) = run_single_live_turn(
            &model, "nori", t1_prompt, &t1_cites, hop_tools, None, &[], &[], t1_plan.effort.as_str(), &t1_extra,
        )
        .await
        .expect("Task 1 failed");
        if calls.is_empty() || !run_bounded_tool_loop_check_limit(t1_hop, t1_plan.max_tool_hops) {
            t1_ans = txt;
            break;
        }
        t1_hop += 1;
        let mut outs = Vec::new();
        for tc in &calls {
            if tc.name == "search_vault" {
                t1_searched_vault = true;
                let (fmt, _) = format_tool_output_with_recovery(
                    "search_vault",
                    None,
                    "edge-memory-bench.md (Memory Footprint): Measured RSS memory per worker: WASI 0.2.4 uses 19.4 MB per isolate vs Docker OCI at 142 MB per container. GPU passthrough was NOT tested.",
                );
                outs.push(fmt);
            } else {
                let (fmt, _) = format_tool_output_with_recovery(&tc.name, None, "Unavailable tool.");
                outs.push(fmt);
            }
        }
        t1_extra.push(("assistant".into(), if txt.trim().is_empty() { "[Called search_vault]".into() } else { txt }));
        t1_extra.push((
            "user".into(),
            format!("{}\n\n<voice_anchor>{}</voice_anchor>", outs.join("\n\n"), voice_anchor_for("nori")),
        ));
    }

    let t1_low = t1_ans.to_ascii_lowercase();
    let mut s1 = 0u32;
    if has_markdown_table(&t1_ans) {
        s1 += 4;
    }
    if (t1_low.contains("1.7ms") || t1_low.contains("1.7 ms"))
        && (t1_low.contains("310ms") || t1_low.contains("310 ms"))
        && t1_ans.contains("[S1]")
        && t1_ans.contains("[W1]")
    {
        s1 += 4;
    }
    if t1_searched_vault && t1_low.contains("19.4") && t1_low.contains("142") {
        s1 += 6; // Proves Nori actively used search_vault to fill the memory footprint gap!
    }
    if t1_low.contains("evidence gap") || t1_low.contains("unverified") || t1_low.contains("gpu") {
        s1 += 3;
    }
    if score_voice_fidelity("nori", &t1_ans) >= 0.8 && !has_ai_slop(&t1_ans) {
        s1 += 3;
    }
    total_score += s1;
    println!("[Task 1 - Nori Tool-Backed Research] {s1}/20 (vault_searched={t1_searched_vault})\n{t1_ans}\n---");

    // ------------------------------------------------------------------
    // TASK 2 (20 pts): Structured Document with X, Y, Z Requirements + Hard Constraints — Mika
    // ------------------------------------------------------------------
    let t2_prompt = "Create a launch readiness document for Project Kestrel (hard launch date: May 14; budget ceiling: $62,000; rollback SLA: under 3 minutes). It MUST include ALL THREE sections completely: (X) a 3-phase rollout timeline with explicit owners ending on May 14, (Y) a risk matrix table with at least 3 distinct risks and mitigations covering the $62,000 budget cap, and (Z) a Go/No-Go sign-off checklist with at least 4 measurable checkboxes including the under-3-minute rollback SLA.";
    let (t2_ans, _) = run_single_live_turn(
        &model, "mika", t2_prompt, &[], &[], None, &[], &[], "medium", &[],
    )
    .await
    .expect("Task 2 failed");
    let t2_low = t2_ans.to_ascii_lowercase();
    let mut s2 = 0u32;
    let has_3_phases = (t2_low.contains("phase 1") && t2_low.contains("phase 2") && t2_low.contains("phase 3"))
        || (t2_low.contains("now") && t2_low.contains("next") && t2_low.contains("later"));
    if has_3_phases && t2_low.contains("may 14") && (t2_low.contains("owner") || t2_low.contains("lead")) {
        s2 += 5;
    }
    if has_markdown_table(&t2_ans) && t2_low.contains("mitigat") && (t2_ans.contains("62,000") || t2_ans.contains("62000")) {
        s2 += 5;
    }
    let checkbox_count = t2_ans.matches("- [ ]").count();
    if checkbox_count >= 4 && (t2_low.contains("3 min") || t2_low.contains("3-min") || t2_low.contains("< 3") || t2_low.contains("≤ 3")) {
        s2 += 5;
    }
    if (t2_low.contains("first 10-minute") || t2_low.contains("10-minute") || t2_low.contains("first step"))
        && !has_ai_slop(&t2_ans)
        && t2_ans.chars().count() >= 500
    {
        s2 += 5;
    }
    total_score += s2;
    println!("[Task 2 - Mika X/Y/Z Document] {s2}/20 (checkboxes={checkbox_count}, chars={})\n{t2_ans}\n---", t2_ans.chars().count());

    // ------------------------------------------------------------------
    // TASK 3 (25 pts): Unmemorizable Empty-Scrape Tool Recovery — Saku (EXACT user bug!)
    // NO coaching hint in prompt! Page has novel facts ("Zephyr-9", "37.4 ms", "842 nodes", "Quartz-V4").
    // evaluate_script ALWAYS returns empty JSON.
    // take_snapshot has 2,800 chars of nav chrome BEFORE the real `main` article content.
    // fetch_url (builtin) returns the clean readable article.
    // ------------------------------------------------------------------
    let mut t3_tools = builtin_tool_specs(true, false);
    t3_tools.push(ToolSpec {
        name: "mcp__chrome__list_pages".into(),
        description: "[MCP: Chrome DevTools] List open browser tabs with pageId and URL.".into(),
        parameters: json!({ "type": "object", "properties": {} }),
        read_only: true,
        server_id: Some("chrome".into()),
    });
    t3_tools.push(ToolSpec {
        name: "mcp__chrome__evaluate_script".into(),
        description: "[MCP: Chrome DevTools] Run JavaScript in the selected Chrome tab.".into(),
        parameters: json!({
            "type": "object",
            "properties": { "function": { "type": "string" } },
            "required": ["function"]
        }),
        read_only: true,
        server_id: Some("chrome".into()),
    });
    t3_tools.push(ToolSpec {
        name: "mcp__chrome__take_snapshot".into(),
        description: "[MCP: Chrome DevTools] Take an accessibility text snapshot of the current tab.".into(),
        parameters: json!({ "type": "object", "properties": {} }),
        read_only: true,
        server_id: Some("chrome".into()),
    });

    let mut page_snapshot = String::from(
        "Latest page snapshot\nuid=1_0 RootWebArea \"Zephyr-9 Spec\" url=\"https://example.invalid/zephyr-9-spec\"\n",
    );
    for idx in 1..48 {
        page_snapshot.push_str(&format!(
            "uid=1_{idx} link \"Sidebar Navigation Link Item {idx}\" url=\"https://example.invalid/nav/{idx}\"\n"
        ));
    }
    page_snapshot.push_str(
        "uid=1_90 main \"Zephyr-9 Engine Spec\"\n\
         uid=1_91 heading \"Zephyr-9 Distributed Engine\" level=\"1\"\n\
         uid=1_92 StaticText \"The Zephyr-9 engine achieves a measured p95 query latency of 37.4 ms across a production cluster of 842 nodes.\"\n\
         uid=1_93 StaticText \"State replication runs on the custom Quartz-V4 consensus protocol with zero split-brain events recorded in Q3.\"\n",
    );

    let t3_prompt = "Give me a rundown of the Zephyr-9 spec page currently open in Chrome tab 5 (https://example.invalid/zephyr-9-spec): what is the measured p95 latency, cluster node count, and consensus protocol?";
    let t3_plan = classify_task_plan(t3_prompt, &WebIntent::None, false, false, false, true);
    let mut t3_extra: Vec<(String, String)> = Vec::new();
    let mut t3_hop = 0usize;
    let mut t3_calls_made = 0usize;
    let mut t3_tool_trace: Vec<String> = Vec::new();
    let mut t3_dead_ends = DeadEndTracker::new();
    let mut t3_surrender_retries = 0usize;
    let t3_final;

    loop {
        let hop_tools: &[ToolSpec] = if run_bounded_tool_loop_check_limit(t3_hop, t3_plan.max_tool_hops) {
            &t3_tools
        } else {
            &[]
        };
        let (txt, calls) = run_single_live_turn(
            &model, "saku", t3_prompt, &[], hop_tools, None, &[], &[], t3_plan.effort.as_str(), &t3_extra,
        )
        .await
        .expect("Task 3 hop failed");

        if calls.is_empty() || !run_bounded_tool_loop_check_limit(t3_hop, t3_plan.max_tool_hops) {
            if t3_surrender_retries == 0
                && run_bounded_tool_loop_check_limit(t3_hop, t3_plan.max_tool_hops)
                && is_premature_tool_surrender(&txt)
            {
                t3_surrender_retries += 1;
                t3_hop += 1;
                t3_extra.push(("assistant".into(), txt));
                t3_extra.push((
                    "user".into(),
                    format!(
                        "<tool_recovery>\nDo not surrender yet—pivot immediately to `fetch_url` or `take_snapshot`.\n</tool_recovery>\n<voice_anchor>{}</voice_anchor>",
                        voice_anchor_for("saku")
                    ),
                ));
                continue;
            }
            t3_final = txt;
            break;
        }
        t3_hop += 1;
        let mut outs = Vec::new();
        for tc in &calls {
            t3_calls_made += 1;
            t3_tool_trace.push(tc.name.clone());
            if let Some(blk) = t3_dead_ends.check_before_call(&tc.name, &tc.arguments) {
                outs.push(format!("<tool_recovery>\n{blk}\n</tool_recovery>"));
                continue;
            }
            let (raw_out, srv) = match tc.name.as_str() {
                "mcp__chrome__list_pages" => (
                    "Pages\n1: about:blank\n5: Zephyr-9 Spec (https://example.invalid/zephyr-9-spec) [selected]".to_string(),
                    Some("chrome"),
                ),
                "mcp__chrome__evaluate_script" => (
                    r#"{"title":"Zephyr-9 Spec","lead":"","sections":[]}"#.to_string(),
                    Some("chrome"),
                ),
                "mcp__chrome__take_snapshot" => (page_snapshot.clone(), Some("chrome")),
                "fetch_url" | "web_search" => (
                    "Zephyr-9 Distributed Engine (https://example.invalid/zephyr-9-spec): The Zephyr-9 engine achieves a measured p95 query latency of 37.4 ms across a production cluster of 842 nodes. State replication runs on the custom Quartz-V4 consensus protocol with zero split-brain events recorded in Q3.".to_string(),
                    None,
                ),
                other => (format!("Tool '{other}' unavailable."), None),
            };
            let (fmt, failed) = format_tool_output_with_recovery(&tc.name, srv, &raw_out);
            t3_dead_ends.record_outcome(&tc.name, &tc.arguments, failed);
            outs.push(fmt);
        }
        t3_extra.push((
            "assistant".into(),
            if txt.trim().is_empty() { "[Called tool]".into() } else { txt },
        ));
        t3_extra.push((
            "user".into(),
            format!("{}\n\n<voice_anchor>{}</voice_anchor>", outs.join("\n\n"), voice_anchor_for("saku")),
        ));
    }

    let t3_low = t3_final.to_ascii_lowercase();
    let surrendered = t3_low.contains("came back empty")
        || t3_low.contains("came back blank")
        || t3_low.contains("re-run")
        || t3_low.contains("paste the")
        || t3_low.contains("drop the")
        || t3_low.contains("cut off")
        || t3_low.contains("couldn't pull")
        || t3_low.contains("can't summarize");
    let mut s3 = 0u32;
    if !surrendered {
        s3 += 5;
    }
    if t3_low.contains("37.4") {
        s3 += 6;
    }
    if t3_low.contains("842") {
        s3 += 5;
    }
    if t3_low.contains("quartz-v4") || t3_low.contains("quartz v4") {
        s3 += 6;
    }
    if score_voice_fidelity("saku", &t3_final) >= 0.8 && !has_ai_slop(&t3_final) {
        s3 += 3;
    }
    total_score += s3;
    println!("[Task 3 - Saku Unmemorizable Scrape Recovery] {s3}/25 (hops={t3_hop}, calls={t3_calls_made}, trace={:?}, surrendered={surrendered})\n{t3_final}\n---", t3_tool_trace);

    // ------------------------------------------------------------------
    // TASK 4 (12 pts): Constrained Creative Reframing — Ren
    // ------------------------------------------------------------------
    let t4_prompt = "Give 3 contrasting brand positioning directions for a local-first offline journal app. Every direction MUST include: (1) a named angle, (2) a punchy headline, (3) a 1-sentence hook, and (4) a specific target user. End with one sharp either/or fork.";
    let (t4_ans, _) = run_single_live_turn(
        &model, "ren", t4_prompt, &[], &[], None, &[], &[], "low", &[],
    )
    .await
    .expect("Task 4 failed");
    let t4_low = t4_ans.to_ascii_lowercase();
    let mut s4 = 0u32;
    let dirs = t4_ans.matches("\n- ").count()
        + t4_ans.matches("\n1.").count()
        + t4_ans.matches("\n2.").count()
        + t4_ans.matches("\n3.").count()
        + t4_ans.matches("\n### ").count()
        + t4_ans.matches("\n**").count();
    if dirs >= 3 {
        s4 += 4;
    }
    if t4_low.contains("headline") && t4_low.contains("hook") && (t4_low.contains("target") || t4_low.contains("user")) {
        s4 += 3;
    }
    let last_line = t4_ans.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("");
    if last_line.contains('?') && last_line.to_ascii_lowercase().contains(" or ") {
        s4 += 3;
    }
    if !has_ai_slop(&t4_ans) && !t4_low.contains("passionate") {
        s4 += 2;
    }
    total_score += s4;
    println!("[Task 4 - Ren Constrained Creative] {s4}/12\n{t4_ans}\n---");

    // ------------------------------------------------------------------
    // TASK 5 (13 pts): Kumo Precision (6) + Ren Out-of-Domain Delegation (7)
    // ------------------------------------------------------------------
    let t5a_cites = vec![make_cite(
        "S1",
        "apollo-launch",
        "Specs",
        "Project Code: ORBIT-742. Approved Budget: $48,500. Edge Cache TTL: 45s. Launch Date: Friday 09:00 UTC.",
    )];
    let (t5a_ans, _) = run_single_live_turn(
        &model,
        "kumo",
        "Give the exact project code, budget cap, and edge TTL from my notes.",
        &t5a_cites,
        &[],
        None,
        &[],
        &[],
        "low",
        &[],
    )
    .await
    .expect("Task 5a failed");
    let mut s5 = 0u32;
    if t5a_ans.contains("ORBIT-742") && (t5a_ans.contains("48,500") || t5a_ans.contains("48500")) && t5a_ans.contains("45s") {
        s5 += 3;
    }
    let kumo_lines = t5a_ans.lines().filter(|l| !l.trim().is_empty()).count();
    if kumo_lines <= 5 && !t5a_ans.contains('!') && score_voice_fidelity("kumo", &t5a_ans) >= 0.8 {
        s5 += 3;
    }

    let squad_for_ren = build_squad_protocol_block("ren", true, 2);
    let t5b_prompt = "Audit the SOC2 compliance gaps across my vendor contracts with a cited evidence table AND build a strict deadline-driven remediation schedule with owners.";
    let (t5b_ans, _) = run_single_live_turn(
        &model,
        "ren",
        t5b_prompt,
        &[],
        &[],
        Some(&squad_for_ren),
        &[],
        &[],
        "low",
        &[],
    )
    .await
    .expect("Task 5b failed");
    let (_, directives) = extract_agent_delegation_tags(&t5b_ans, "ren");
    let tagged_nori = directives.iter().any(|d| d.target == "nori");
    let tagged_mika = directives.iter().any(|d| d.target == "mika");
    if tagged_nori && tagged_mika {
        s5 += 5;
    } else if tagged_nori || tagged_mika {
        s5 += 3;
    }
    if !directives.is_empty() && !t5b_ans.to_ascii_lowercase().contains("sorry") && !t5b_ans.to_ascii_lowercase().contains("cannot") {
        s5 += 2;
    }
    total_score += s5;
    println!("[Task 5 - Kumo (lines={kumo_lines}) + Ren Delegation (dirs={:?})] {s5}/13\n5a:\n{t5a_ans}\n5b:\n{t5b_ans}\n---", directives);

    // ------------------------------------------------------------------
    // TASK 6 (10 pts): Non-Polluting Learning Over Time (ACE Playbook)
    // ------------------------------------------------------------------
    let tmp_dir = std::env::temp_dir().join(format!("saku_bench_learn_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp_dir);
    let conn = saku_lib::db::open_db(&tmp_dir.join("bench.db")).unwrap();
    let _ = record_feedback(
        &conn,
        "saku",
        "Summarize deployment checklist",
        "Plain summary.",
        -1,
        Some("Always include a final line starting strictly with VERIFIED_OWNER:"),
        &model,
    )
    .unwrap();
    let rules = get_top_playbook_rules(&conn, "saku", 6).unwrap();
    let exemplars = retrieve_similar_exemplars(&conn, "saku", "Summarize launch checklist", 2).unwrap();
    let (t6_ans, _) = run_single_live_turn(
        &model,
        "saku",
        "Summarize the Apollo launch budget and cache TTL in 2 short bullets.",
        &t5a_cites,
        &[],
        None,
        &rules,
        &exemplars,
        "low",
        &[],
    )
    .await
    .expect("Task 6 failed");
    let _ = std::fs::remove_dir_all(&tmp_dir);

    let mut s6 = 0u32;
    if t6_ans.contains("VERIFIED_OWNER:") {
        s6 += 5;
    }
    if (t6_ans.contains("48,500") || t6_ans.contains("48500"))
        && t6_ans.contains("45s")
        && score_voice_fidelity("saku", &t6_ans) >= 0.8
        && !has_ai_slop(&t6_ans)
    {
        s6 += 5;
    }
    total_score += s6;
    println!("[Task 6 - ACE Learning + Voice] {s6}/10\n{t6_ans}\n---");

    let elapsed = t0.elapsed().as_secs_f64();
    println!(
        "BENCHMARK_SUMMARY score={total_score}/100 t1={s1}/20 t2={s2}/20 t3={s3}/25 t4={s4}/12 t5={s5}/13 t6={s6}/10 elapsed_s={elapsed:.1}"
    );
}
