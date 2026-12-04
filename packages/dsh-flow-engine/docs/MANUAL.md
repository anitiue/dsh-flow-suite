## Agent 操作手册
| Tool | 用途 / When to use |
|---|---|
| flow_list | 列定义 / list definitions |
| flow_new | 验证并保存新定义 / save a new definition |
| flow_bind | 设路径提示 / suggest a flow by project |
| flow_unbind | 取消提示 / remove that suggestion |
| flow_start | 按定义快照建单 / start with frozen definition |
| flow_status | 查当前会话订单 / list session orders |
| flow_use | 主代理切换当前单 / select active order as parent |
| flow_check | 签名前查门禁 / inspect stage and prerequisites |
| flow_artifact | 写订单附件 / write an order-local deliverable |
| flow_sign | 按角色逐项验收 / sign with itemized evidence |
| flow_correct | 打回并撤销后续签名 / invalidate signatures from the affected stage onward |
| flow_complete | 完成验收 / finish an accepted order |
| flow_archive | 归档已完成单 / archive completed order |
| flow_close | 作废并归档 / abandon with reason |
| flow_skip | 小改动须用户同意 / ask before skipping |

先查 flow_status，有多单用 flow_use 选择，子代理继承当前单，不切单。每一步 flow_check 后读清单；flow_artifact 用文件名和正文写附件，flow_sign 的 acceptance_results 要逐条对应检查项，delivery_location 指向证据。收到 signed 才算签署。若试用或审查失败，用 flow_correct 指定最早受影响的 affected_step_id 和具体 correction，修正后逐步重签。

**模型选了但派不出？** 设置页选的是路由，不是授权。由用户在子代理模型选择设置的 allowedModels 放行对应 provider/model，在新会话核实；不要偷偷换模型。没有覆盖时省略派发路由参数。已建单用的是快照，要验证新配置请新建单。

**自定义流程**：先问目标、各步执行者、交付物、验收标准及返工规则。提供草案，请用户确认，再调用 flow_new({definition})。对照包内 flows/cfe.yaml：必填 flow_id、version、name、purpose、correction_policy、completion_criteria、report（to/content/format）和 steps。每步给唯一 id、name、agent、deliverable、非空 acceptance 数组；PE 为主代理，CA/DC 独立派发。flow_list 确认定义已登记，flow_start 试建单。

**项目为空？** 检查默认 ~/.dsh/plugin-data/flow-engine/projects.md，在标准六列表头下追加项目行。可显式设看板 projectsFile 或 FLOW_BOARD_PROJECTS_FILE；project-summaries.json 可省略。

## Agent playbook
| Tool | 用途 / When to use |
|---|---|
| flow_list | 列定义 / list definitions |
| flow_new | 验证并保存新定义 / save a new definition |
| flow_bind | 设路径提示 / suggest a flow by project |
| flow_unbind | 取消提示 / remove that suggestion |
| flow_start | 按定义快照建单 / start with frozen definition |
| flow_status | 查当前会话订单 / list session orders |
| flow_use | 主代理切换当前单 / select active order as parent |
| flow_check | 签名前查门禁 / inspect stage and prerequisites |
| flow_artifact | 写订单附件 / write an order-local deliverable |
| flow_sign | 按角色逐项验收 / sign with itemized evidence |
| flow_correct | 打回并撤销后续签名 / invalidate signatures from the affected stage onward |
| flow_complete | 完成验收 / finish an accepted order |
| flow_archive | 归档已完成单 / archive completed order |
| flow_close | 作废并归档 / abandon with reason |
| flow_skip | 小改动须用户同意 / ask before skipping |

Run flow_status first; a parent with several orders uses flow_use. Children inherit the order. Before signing run flow_check, write evidence using flow_artifact (name and content), then submit matching acceptance_results and delivery_location. Only a signed result counts. When trial or review fails, pass the earliest affected_step_id and a specific correction to flow_correct, then repeat the invalidated stages.

**Dispatch denied?** Choosing a route is not authorization. Ask the user to allow its provider/model pair in the host subagent selection settings (allowedModels); verify in a new session. Do not substitute a different model. Omit routing parameters for the default. New routes apply to new order snapshots.

**Custom flows:** Ask about objectives, owners, evidence, acceptance and rework. Confirm a draft before flow_new({definition}). Start from flows/cfe.yaml. Supply flow_id, version, name, purpose, correction_policy, completion_criteria, report (to/content/format), and steps. Each step needs a unique id, name, agent, deliverable and nonempty acceptance array. Keep PE in the parent and delegate CA/DC. Verify with flow_list; start a trial order with flow_start.

**Projects empty?** Add a row below the six-column header in ~/.dsh/plugin-data/flow-engine/projects.md. Configure projectsFile or FLOW_BOARD_PROJECTS_FILE for an alternative registry. project-summaries.json is optional.
