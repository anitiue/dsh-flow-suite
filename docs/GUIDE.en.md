# DSH Flow Suite · Complete User & Agent Guide

[中文手册](GUIDE.zh.md) · [Back to English Home](../README.en.md)

> This guide is written for **both humans and DSH agents**: users can follow it directly, and agents can consult it whenever a user asks *"How do I use Flow Engine?"*, *"How do I pick models per stage?"*, or *"Help me build a custom flow."*

---

## 1. Core Concept: What Is Flow Engine & When to Use It?

**Flow Engine is a general-purpose workflow framework for DSH—not a coding-only tool.** Workflows are stored as definition files that can describe any structured process (stages, roles, deliverables, itemized acceptance criteria, and rollback rules). The bundled `cfe` (Code Delivery) flow is simply a working starter example.

- **Use it for**: Work that requires a **fixed process, long-term discipline, multi-stage/multi-role handoffs, and auditability** (software delivery, editorial & fact-checking, research synthesis, document QA, or any repeatable SOP).
- **Skip it for**: Quick questions, typo fixes, or ad-hoc one-off tasks (if a tiny edit pops up in a flow-managed project, `flow_skip` asks the user before bypassing the flow).

DSH Flow Suite turns polite conventions into **hard constraints** with four mechanisms:
1. **Hard Stage Gates**: Orders advance one stage at a time. Until the prerequisite step is signed, downstream writes or dispatches are blocked by the plugin; each order freezes a snapshot of its definition at start and is scoped by project.
2. **Role Separation**: Within one order, execution and review cannot be signed by the same agent identity—preventing "looks done" deliverables with skipped checks.
3. **Per-Stage Model Routing (`Flow Models`)**: Assign models per delegated stage across any flow in DSH **Settings → Flow Models**. Leave blank to use the main session default. Changes only affect newly created orders.
4. **Traceable Rework (`flow_correct`)**: When a trial or review fails, roll back to the earliest affected stage. Downstream signatures are invalidated automatically and every event is stored in an append-only log.

---

## 2. Installation & Verification

> **Compatibility**: Requires DSH `>= 0.2.1-rc.2` (historically tested on `0.2.1-rc.x`; theoretically compatible with `0.2.2-rc.5`).

1. **Link both packages** (keep the checkout directory in place and use absolute paths):
   ```bash
   dsh plugin --profile desktop add link:<absolute-path>/packages/dsh-flow-engine
   dsh plugin --profile desktop add link:<absolute-path>/packages/dsh-flow-board
   ```
2. **Register & restart**:
   - Ensure `"dsh-flow-engine"` and `"dsh-flow-board"` are in `dsh.profile.bundles` inside `~/.dsh/profiles/desktop/package.json`.
   - Restart DSH, open a new session, and ask your agent to **"list available flows"**. You should see `cfe`, and **Flow Board** should appear in the left sidebar.
3. **Install the Teaching Skill (Recommended)**:
   - Copy the entire `skills/flow-engine-guide/` folder to `DSH_HOME/skills/`.
   - Start a new session and ask *"How do I use Flow Engine?"* or *"Help me design a custom flow."*

---

## 3. Everyday Prompts You Can Copy

| Goal | What to Tell Your Agent |
| --- | --- |
| See available workflows | *"List all available flows."* |
| Start a feature with `cfe` | *"Use `cfe` to add a login page to this project."* |
| Check current progress | *"Check the current flow order status."* |
| Reject during user trial | *"I tried it and the submit button does nothing—send it back for fixes."* |
| Approve user trial | *"Trial passed—move to independent review."* |
| Switch between parallel orders | *"Show all running orders in this session and switch to order X."* |
| Create a non-coding workflow | *"Create a weekly-report flow: gather notes first, draft with one model, fact-check with another, then my final sign-off."* |
| Skip flow for a tiny typo fix | *"This is just a one-word typo—let's skip the flow."* (Agent must ask via `flow_skip` first.) |

---

## 4. Per-Stage Models & Troubleshooting

### How to pick models
1. Open DSH **Settings → Flow Models**.
2. Locate `cfe` (or your custom flow) and choose a model for `implement`, `review`, or any delegated step.
3. Leave it blank / *"Follow definition"* to use the main session default model.
4. `PE` runs in the parent session and does not dispatch subagents, so it does not require a model route.

### Selected a model, but dispatch was denied?
- **Why**: Selecting a route in Flow Models does **not** automatically authorize that model for subagent execution.
- **Fix**: Add the `provider/model` pair to your DSH subagent model selection allowlist (`allowedModels`), **restart DSH**, and verify in a **new session**.
- **Rule**: Never silently swap to another model when a route is blocked or failing—stop and report to the user.
- **Why didn't an existing order update?**: Every order freezes a snapshot of its flow definition at `flow_start`. New routes apply only to newly created orders.

---

## 5. Flow Board & Dedicated Registry (`projects.md`)

Flow Board provides three read-only views:
- **Overview**: Active orders, current step status, and archived orders.
- **Flows**: All installed flow definitions, roles, and acceptance checklists.
- **Projects**: Reads Flow Engine's dedicated project registry automatically:
  ```text
  ~/.dsh/plugin-data/flow-engine/projects.md
  ```

### Why is the Projects view empty?
On first initialization, Flow Engine creates `projects.md` with a standard 6-column header (never overwriting existing data). Add a row beneath the header—or let `PE` record it during `cfe`'s `deliver` step—and refresh Flow Board.
- To point Flow Board to a custom file, configure `projectsFile` or set `FLOW_BOARD_PROJECTS_FILE`.
- `project-summaries.json` is optional; omitting it never breaks any view.

---

## 6. Building Custom Flows (`flow_new`)

No need to write YAML by hand—describe your workflow to your agent:
1. **Clarify**: Agree on purpose, stages, role per stage (`PE` in parent vs. delegated roles), deliverables, acceptance items, and rework policy.
2. **Confirm draft**: Review the agent's proposed definition.
3. **Save**: Agent validates and saves it via `flow_new({ definition })`.
4. **Verify**: Check with `flow_list` and start a trial order with `flow_start`.

> **Schema quick check (mirror `flows/cfe.yaml`)**:
> Required top-level fields: `flow_id`, `version`, `name`, `purpose`, `correction_policy`, `completion_criteria`, `report` (`to`, `content`, `format`), and `steps`.
> Each step requires unique `id`, `name`, `agent`, `deliverable`, and a non-empty `acceptance` array. Leave `provider` / `model` blank in templates so users can bind their own models in Settings.

---

## 7. Reference: All 15 `flow_*` Tools (Agent Playbook)

| Tool | Purpose | Key Rules |
| --- | --- | --- |
| `flow_list` | List installed flow definitions | Verify before starting or after `flow_new` |
| `flow_new` | Validate and save a custom flow | Confirm draft with the user first |
| `flow_bind` | Bind a project-path flow hint | Hint only; does not enforce gates |
| `flow_unbind` | Remove a project-path hint | — |
| `flow_start` | Start an order with a frozen snapshot | Automatically sets the session's active order |
| `flow_status` | Inspect active & running orders | Check before acting |
| `flow_use` | Switch active order in parent session | Parent only; subagents inherit the active order |
| `flow_check` | Inspect gate status & checklist | Run before dispatching or signing |
| `flow_artifact` | Write deliverables to the order directory | Use for `confirm.md`, `user-notes.md`, etc. (avoids sandbox prompts) |
| `flow_sign` | Sign current step with itemized results | Match every acceptance item and point `delivery_location` to evidence |
| `flow_correct` | Roll back and invalidate later signatures | Pass earliest `affected_step_id` and concrete `correction` |
| `flow_complete` | Finish an order after all gates pass | Provide an acceptance statement |
| `flow_archive` | Move a completed order to archive | Still visible in Flow Board |
| `flow_close` | Abandon a running order with reason | Moves to archive |
| `flow_skip` | Ask user before skipping for tiny edits | Parent only; requires explicit user consent |

### Non-Negotiable Agent Discipline
- **Checking status ≠ approval to start**: Always confirm scope with the user before starting or signing `confirm`.
- **Never fake user trials**: `user_trial` must record genuine feedback from the user.
- **Use `flow_artifact` for order files**: Order directories live outside the workspace.
- **Only a signed response counts**: Do not advance until `flow_sign` returns success.
