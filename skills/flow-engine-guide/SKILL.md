---
name: flow-engine-guide
description: 帮助使用流程引擎、选模型、建自定义流程；guide users through Flow Engine, model selection and custom flow creation.
---
Ask which outcome the user wants: first order, route setup, or custom flow. Read docs/AGENT-GUIDE.md in the installed dsh-flow-engine package first. Teach in the user's language, one verifiable step at a time. 使用当前用户语言，先读引擎包内手册。查看状态不等于同意建单；先确认范围，再建单；不要替用户确认试用。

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
