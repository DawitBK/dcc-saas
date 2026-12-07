# Operational engine and channel links

The portal talks to the operational engine only through `portal/engine-client`. Publishing still passes through `GovernedEngine`.

## Endpoints

| Method | Path                                      | Permission       | Notes                                                                                                                                                                                                                                                                                                       |
| ------ | ----------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/engine/status`                      | `account.read`   | Reports the configured provider and whether live verification has been completed.                                                                                                                                                                                                                           |
| GET    | `/api/engine/channels`                    | `account.manage` | Lists channels available from the engine.                                                                                                                                                                                                                                                                   |
| GET    | `/api/engine/networks`                    | `account.read`   | Every network DCC knows (12): what DCC can do (the registry), whether the engine has its developer app set up (`ready`, `needs_app`, `not_reported`; names of what is missing, never a value), channels connected, accounts linked, and what the engine reports the network allows for a connected channel. |
| PATCH  | `/api/social-accounts/:id/engine-channel` | `account.manage` | Links or unlinks a registered account. Send `engineChannelId: null` to unlink.                                                                                                                                                                                                                              |

The live-network adapter is not considered proven on a real network until the developer apps exist and a real post has been made ([DEVELOPER-APPS-PLUG-IN](../engine/DEVELOPER-APPS-PLUG-IN.md)). Against the engine and the practice network it is proven: the 2026-11-29 record.

## What the engine offers beyond publishing (optional interfaces of `portal/engine-client`)

| Interface                   | Methods                                        | Used by                                          |
| --------------------------- | ---------------------------------------------- | ------------------------------------------------ |
| `InboxEngine`               | list the inbox, reply                          | the inbox screens                                |
| `ModerationEngine`          | hide, delete, block a comment                  | `POST /api/inbox/moderation/{hide,delete,block}` |
| `RemovalEngine`             | take a published post down from its network    | `POST /api/publications/:id/remove`              |
| `CapabilityReportingEngine` | what each connected channel's network allows   | `GET /api/engine/networks`                       |
| `ProviderReportingEngine`   | which networks have their developer app set up | `GET /api/engine/networks`                       |

An engine that lacks one simply does not implement it; DCC then says so in words. A network that offers no way answers 422 with its own reason; DCC records that as `not_supported` (comments) or asks the person to take the post down in the network and confirm (`removedByHand`).
