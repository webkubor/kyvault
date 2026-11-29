# Broker 与设备台账

Broker 负责本地保管根密钥、校验公钥、管理逐项授权与撤销。管理员通过 `--fleet <file>` 指定设备台账。JSON 顶层的 `servers` 数组提供主机身份，每项包含 `id`、`public_ip`，可选 `agent_id` 和 `ssh_alias`。

`ky broker adopt` 和 `ky broker admit` 都从指定台账核对主机。缺少公网地址时拒绝领养。多台设备可共享来源 IP，各自的 SSH 公钥指纹区分设备身份。凭据授权按 ref 和有效期分别登记。
