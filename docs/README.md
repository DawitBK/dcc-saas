# Documentation

| Folder                                               | What is in it                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [architecture/](architecture/ARCHITECTURE.md)        | The architecture, the diagrams, and eleven decision records (ADRs)                                     |
| [security/](security/SECURITY-STANDARDS.md)          | Standards, tenancy and row-level security, the audit trail, the threat model, incident playbooks       |
| [identity-and-sso/](identity-and-sso/INTEGRATION.md) | How DCC signs people in through an OpenID Connect provider; two-factor sign-in; registering the client |
| [database/](database/DATABASE.md)                    | The data model, the two database roles, migrations                                                     |
| [api/](api/README.md)                                | The API, module by module, with the checked-in OpenAPI document                                        |
| [engine/](engine/POSTIZ-INTEGRATION.md)              | The publishing engine (Postiz): integration, the approval gate it cannot bypass, licensing, the guides |
| [integrations/](integrations/README.md)              | One page per social network: what it allows and what its developer app needs                           |
| [devops/](devops/ENVIRONMENTS.md)                    | Environments, backup and recovery, deployment and rollback, secrets and keys, monitoring               |
| [testing/](testing/INTEGRATION-TEST-PLAN.md)         | The integration test plan, acceptance scripts per role, the accessibility and usability plan           |
| [design/](design/UX-DIRECTION.md)                    | The UX direction                                                                                       |

## A note on identifiers you will meet

This is the company-neutral edition of a product that was built for a group of companies. The code and some documents cite identifiers from the source project's own records, such as decision numbers (`D-27`), assumption numbers (`ASM-03`) and task numbers (`H-11`). Those records are internal to the source project and are not part of this edition, so read such an identifier as a pointer to a record you do not have. The architecture decision records (ADRs) are included in full: [decision records](architecture/decisions/README.md).
