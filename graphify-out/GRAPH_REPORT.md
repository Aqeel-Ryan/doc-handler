# Graph Report - logistics  (2026-11-15)

## Corpus Check
- 294 files · ~882,886 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 3550 nodes · 8202 edges · 214 communities (164 shown, 45 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 136 edges (avg confidence: 0.83)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18
- Community 19
- Community 20
- Community 21
- Community 22
- Community 23
- Community 24
- Community 25
- Community 26
- Community 27
- Community 28
- Community 29
- Community 30
- Community 31
- Community 32
- Community 33
- Community 34
- Community 35
- Community 36
- Community 37
- Community 38
- Community 39
- Community 40
- Community 41
- Community 42
- Community 43
- Community 44
- Community 45
- Community 46
- Community 47
- Community 48
- Community 49
- Community 50
- Community 51
- Community 52
- Community 53
- Community 54
- Community 55
- Community 56
- Community 57
- Community 58
- Community 59
- Community 60
- Community 61
- Community 62
- Community 63
- Community 64
- Community 65
- Community 66
- Community 67
- Community 68
- Community 69
- Community 70
- Community 71
- Community 72
- Community 73
- Community 74
- Community 75
- Community 76
- Community 77
- Community 78
- Community 79
- Community 80
- Community 81
- Community 82
- Community 83
- Community 84
- Community 85
- Community 86
- Community 87
- Community 88
- Community 89
- Community 90
- Community 91
- Community 92
- Community 93
- Community 94
- Community 95
- Community 96
- Community 97
- Community 98
- Community 99
- Community 100
- Community 101
- Community 102
- Community 103
- Community 104
- Community 105
- Community 106
- Community 107
- Community 108
- Community 109
- Community 110
- Community 111
- Community 112
- Community 113
- Community 114
- Community 115
- Community 116
- Community 117
- Community 118
- Community 119
- Community 120
- Community 121
- Community 122
- Community 123
- Community 124
- Community 125
- Community 126
- Community 127
- Community 128
- Community 129
- Community 130
- Community 131
- Community 132
- Community 133
- Community 134
- Community 135
- Community 136
- Community 137
- Community 138
- Community 139
- Community 140
- Community 141
- Community 142
- Community 143
- Community 144
- Community 145
- Community 146
- Community 148
- Community 149
- Community 150
- Community 151
- Community 152
- Community 153
- Community 154
- Community 155
- Community 156
- Community 157
- Community 158
- Community 159
- Community 160
- Community 161
- Community 162
- Community 163
- Community 164
- Community 165
- Community 166
- Community 167
- Community 168
- Community 169
- Community 170
- Community 171
- Community 172
- Community 173
- Community 174
- Community 177
- Community 178
- Community 179
- Community 180
- Community 181
- Community 183
- Community 184
- Community 185
- Community 186
- Community 187
- Community 188
- Community 189
- Community 190
- Community 191
- Community 192
- Community 193
- Community 194
- Community 195
- Community 196
- Community 197
- Community 198
- Community 199
- Community 200
- Community 201
- Community 202
- Community 203
- Community 204
- Community 205
- Community 206
- Community 207
- Community 208
- Community 209
- Community 210
- Community 211
- Community 212

## God Nodes (most connected - your core abstractions)
1. `withTenant()` - 105 edges
2. `apiFetch()` - 76 edges
3. `react` - 58 edges
4. `vitest` - 55 edges
5. `errorText()` - 48 edges
6. `Db` - 43 edges
7. `parse()` - 42 edges
8. `fmtInZone()` - 39 edges
9. `scripts` - 39 edges
10. `AuthedRequest` - 36 edges

## Surprising Connections (you probably didn't know these)
- `rules/ R1–R8 + P1 versioned YAML` --semantically_similar_to--> `Rules as data (rules/R*.yaml)`  [INFERRED] [semantically similar]
  README.md → notes/PLAN.md
- `packages/module-consistency (ingest→extract→verify→reconcile→findings)` --semantically_similar_to--> `Pipeline modules (connectors→intake→classify→extract→normalise→resolve→project→rules→findings→scheduler→compose→dispatch)`  [INFERRED] [semantically similar]
  README.md → notes/PLAN.md
- `CI step: module boundaries (check-boundaries.mjs)` --semantically_similar_to--> `Side effects only at edges (connectors in, dispatch out)`  [INFERRED] [semantically similar]
  .github/workflows/ci.yml → notes/PLAN.md
- `CI check job` --semantically_similar_to--> `postgres 16.6 service`  [INFERRED] [semantically similar]
  .github/workflows/ci.yml → docker-compose.yml
- `fixtures/llm-cassettes recorded model output` --semantically_similar_to--> `Replay harness & marsa diff-rulesets`  [INFERRED] [semantically similar]
  README.md → notes/PLAN.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Removable local mail test module** — tools_dev_mailtest_guide, tools_dev_mailtest_remove, tools_dev_mailtest_results, tools_dev_mailtest_docker_compose_mailtest [EXTRACTED 0.95]
- **Arjes BL trade parties (shipper, consignee, customs release agent)** — fixtures_scans_scan_9493_arjes_bl_arjes_sport_is_life, fixtures_scans_scan_9493_arjes_bl_high_impact, fixtures_scans_scan_9493_arjes_bl_agencia_de_aduanas_grupo_ei [EXTRACTED 1.00]
- **Arjes BL ocean routing Paita to Manzanillo** — fixtures_scans_scan_9493_arjes_bl_port_of_loading_paita, fixtures_scans_scan_9493_arjes_bl_cscl_le_havre_0025w, fixtures_scans_scan_9493_arjes_bl_port_of_discharge_manzanillo, fixtures_scans_scan_9493_arjes_bl_container_csqu3043286 [EXTRACTED 1.00]
- **Shipping instructions to B/L flow** — docs_design_marsa_doc_flow_drawio_shipping_instructions, docs_design_marsa_doc_flow_drawio_draft_bl, docs_design_marsa_doc_flow_drawio_final_bl, docs_design_marsa_doc_flow_drawio_booking_confirmation [EXTRACTED 1.00]
- **Cross-document consistency rules P1, R1-R8** — packages_module_consistency_rules_p1_required_documents, packages_module_consistency_rules_r1_consignee_name, packages_module_consistency_rules_r2_package_count, packages_module_consistency_rules_r3_shipper_name, packages_module_consistency_rules_r4_hs_code, packages_module_consistency_rules_r5_container_numbers, packages_module_consistency_rules_r6_gross_weight, packages_module_consistency_rules_r7_container_check_digit, packages_module_consistency_rules_r8_volume_cbm [EXTRACTED 1.00]
- **Cargo identification fields (container, marks, goods, HS code)** — fixtures_scans_scan_9492_globelink_bl_container_kocu4905694, fixtures_scans_scan_9492_globelink_bl_work_order_kw260109, fixtures_scans_scan_9492_globelink_bl_cargo_motor_vehicle_parts, fixtures_scans_scan_9492_globelink_bl_hs_code_8708_99 [EXTRACTED 1.00]
- **B/L parties: shipper, consignee, carrier and agents** — fixtures_scans_scan_9492_globelink_bl_kapas_co, fixtures_scans_scan_9492_globelink_bl_argus_middle_east, fixtures_scans_scan_9492_globelink_bl_globelink_ocean_line, fixtures_scans_scan_9492_globelink_bl_globelink_korea, fixtures_scans_scan_9492_globelink_bl_globelink_west_star [EXTRACTED 1.00]
- **Bill of Lading parties (shipper, consignee, carrier, customs broker)** — fixtures_scans_scan_9494_shenzhen_ailisheng_trade, fixtures_scans_scan_9494_alejead_pc_sas, fixtures_scans_scan_9494_maersk_line, fixtures_scans_scan_9494_agencia_de_aduanas_siacomex [EXTRACTED 1.00]
- **Shipment routing Shenzhen -> Shanghai -> Buenaventura -> Cali via CSCL LE HAVRE** — fixtures_scans_scan_9494_port_of_loading_shanghai, fixtures_scans_scan_9494_port_of_discharge_buenaventura, fixtures_scans_scan_9494_vessel_cscl_le_havre, fixtures_scans_scan_9494_container_csqu3054383 [EXTRACTED 1.00]
- **Bill of lading parties (shipper, consignee, notify, carrier)** — fixtures_scans_scan_9495_shipper_first_company_limited, fixtures_scans_scan_9495_consignee_to_order, fixtures_scans_scan_9495_notify_good_company_ltd, fixtures_scans_scan_9495_carrier_east_west_lines [EXTRACTED 1.00]
- **Bill of lading parties (shipper, carrier, consignee, delivery agent)** — fixtures_scans_scan_9496_lu_san_chiau_international, fixtures_scans_scan_9496_aof_cargo_logistics, fixtures_scans_scan_9496_ne_enterprises, fixtures_scans_scan_9496_delivery_agent [EXTRACTED 1.00]
- **Local dev stack** — docker_compose_services, services_ocr_readme_tesseract, services_ocr_readme_paddle, docs_running_locally_guide, docs_setup_mac_install [EXTRACTED 1.00]
- **Three-layer OCR fault checking** — docs_archive_next_ocr_and_ui_tier_a_validators, docs_archive_next_ocr_and_ui_dual_read, docs_archive_ui_and_access_findings_auto_apply_gate, docs_archive_next_ocr_and_ui_reviewtask [EXTRACTED 1.00]
- **VGM declaration flow** — docs_design_marsa_doc_flow_drawio_vgm_method_weighbridge, docs_design_marsa_doc_flow_drawio_vgm_method_calculation, docs_design_marsa_doc_flow_drawio_vgm_declaration, docs_design_marsa_doc_flow_drawio_packing_list [EXTRACTED 1.00]
- **Document consistency pipeline** — readme_module_consistency_pipeline, docs_decisions_rule_catalogue, docs_document_fields, docs_state_of_documents_doc_fields [INFERRED 0.75]
- **Test corpora and fixtures for extraction/reconciliation** — test_corpus_synthetic_readme, test_corpus_synthetic_answer_key, test_corpus_readme_and_answer_key, fixtures_synthetic_v2_readme [INFERRED 0.75]
- **Browser check reports** — docs_design_built_checks, docs_design_built_connect_checks, docs_design_built_ui_clean_checks, docs_design_built_v2_checks [INFERRED 0.85]
- **Shipment record fields (cargo, container, routing, freight terms)** — fixtures_scans_scan_9496_cargo_copper_clad_laminates, fixtures_scans_scan_9496_container_temu5140122, fixtures_scans_scan_9496_routing_keelung_pipavav, fixtures_scans_scan_9496_freight_terms [INFERRED 0.85]
- **Rules-as-data: rule schema, tolerance kinds, and specific rules R3/R15** — notes_plan_r3_rule, notes_plan_r15_rule, notes_plan_tolerance_kinds, notes_a_product_and_industry_reconciliation_matrix [INFERRED 0.85]
- **MARSA UI design mockups** — docs_design_reference_01_today_dashboard, docs_design_reference_02_shipment_board, docs_design_reference_03_document_upload_wizard, docs_design_reference_04_sign_in_invite_page [INFERRED 0.85]
- **False-positive defence mechanisms** — notes_plan_hallucination_guard, notes_plan_finding_key, notes_plan_false_positive_ceiling, notes_plan_party_identity_resolution, notes_plan_rule_r3 [INFERRED 0.85]
- **Team access control model** — docs_design_built_team_1360_role_permission_matrix, docs_design_built_team_1360_shipment_scope, docs_design_built_team_1360_service_logins, docs_design_built_team_1360_invite_link [INFERRED 0.85]
- **Today page variants (desktop, mobile, finance)** — docs_design_built_today_1360_today_page_desktop, docs_design_built_today_390_today_page_mobile, docs_design_built_today_finance_1360_today_page_finance [INFERRED 0.95]

## Communities (214 total, 45 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.05
Nodes (41): createApp(), addDocument(), form(), pdf, prepare(), run, sha(), havePdf (+33 more)

### Community 1 - "Community 1"
Cohesion: 0.05
Nodes (60): Doc, ownerLabel(), port(), refSource(), ShipmentPage(), Tab, TABS, tariffCount() (+52 more)

### Community 2 - "Community 2"
Cohesion: 0.06
Nodes (42): AccountPage(), MailPreview(), Preview, NewMessage(), Deleted, Invite, GuidedPage(), metadata (+34 more)

### Community 3 - "Community 3"
Cohesion: 0.06
Nodes (64): BL, CONTAINER_ATTR_LABEL, DEFAULT_WEIGHT_TOLERANCE, evaluateV2(), label(), PairingDecisions, V2_RULE_VERSION, V2Result (+56 more)

### Community 4 - "Community 4"
Cohesion: 0.06
Nodes (55): DEFAULT_MAX_READ_ATTEMPTS, GAVE_UP_MESSAGE, readAgain(), requeueWaitingDocuments(), retryExtraction(), ReviewError, setDocumentType(), extractionV2Enabled() (+47 more)

### Community 5 - "Community 5"
Cohesion: 0.07
Nodes (39): auditActions(), people(), withTenant(), InlineQueue, processDocumentVersion(), CASSETTE_DIR, handleJob(), queries (+31 more)

### Community 6 - "Community 6"
Cohesion: 0.12
Nodes (40): CONTROLLERS, AuthedRequest, DEPS, PUBLIC, Issues, parse(), Need(), NEED_KEY (+32 more)

### Community 7 - "Community 7"
Cohesion: 0.10
Nodes (33): GRANT_WORD, PERM_WORD, GoogleCallback(), PasswordChange(), SignOutEverywhere(), StartReading(), UnmatchedRow(), AcceptInviteForm() (+25 more)

### Community 8 - "Community 8"
Cohesion: 0.06
Nodes (38): ContainerSections(), GroupBlock, GroupCell, GroupDef, GroupTable(), JOB_STEPS, JobStep, JobSteps() (+30 more)

### Community 9 - "Community 9"
Cohesion: 0.12
Nodes (25): mapErrors(), DocumentsController, Body, Controller, Get, HttpCode, Inject, Need (+17 more)

### Community 10 - "Community 10"
Cohesion: 0.07
Nodes (31): port, loadEnv(), createPool(), checksumOf(), defaultDir, migrate(), MigrationChanged, verifyChecksums() (+23 more)

### Community 11 - "Community 11"
Cohesion: 0.10
Nodes (45): connectorFor(), GoogleConnectInput, googleConnector(), imapConnector(), Provider, status(), syncAllMailboxes(), UnmatchedItem (+37 more)

### Community 12 - "Community 12"
Cohesion: 0.09
Nodes (46): GroupDef, typeOfPath(), FieldDef, FieldType, fieldTypeOf(), isCriticalPath(), inferDateOrder(), NormalisedValue (+38 more)

### Community 13 - "Community 13"
Cohesion: 0.08
Nodes (42): addDoc(), AliasResolver, applyLegalForms(), asciiDigits(), collapseWhitespace(), compareCrossScript(), CompareOptions, compareText() (+34 more)

### Community 14 - "Community 14"
Cohesion: 0.08
Nodes (35): BL_COMMON, BL_OPTIONAL, CATALOGUE, CatalogueEntry, CatalogueKey, documentFieldsMarkdown(), KEYS, name() (+27 more)

### Community 15 - "Community 15"
Cohesion: 0.09
Nodes (29): ShowTourBox(), Draft, PartyRequest(), AddressChips(), commit(), Compose(), openSend(), ComposeData (+21 more)

### Community 16 - "Community 16"
Cohesion: 0.10
Nodes (32): GROUPS_V2, shownPaths(), defOf(), EXTRACTION_SCHEMA_VERSION_V2, extractionJsonSchemaV2(), extractionValidatorV2(), FIELD_VALUE_JSON, fieldGuideV2() (+24 more)

### Community 17 - "Community 17"
Cohesion: 0.12
Nodes (36): readCookie(), acceptInvite(), ARGON, assertSafeAuthConfig(), auditTenant(), AuthError, changePassword(), checkPassword() (+28 more)

### Community 18 - "Community 18"
Cohesion: 0.07
Nodes (25): captured, dns, envBefore, mail(), pdf(), pdfBytes, restore, run (+17 more)

### Community 19 - "Community 19"
Cohesion: 0.09
Nodes (32): RecentlyDeleted(), DocCard(), dueText(), NeedRow, needRows(), summary(), TodayPage(), WaitRow (+24 more)

### Community 20 - "Community 20"
Cohesion: 0.07
Nodes (28): DocumentFieldView, DocumentVerifier, DocumentVerifierResult, ShipmentContext, VerificationOutcome, Verifier, VerifierSource, VerifierStatus (+20 more)

### Community 21 - "Community 21"
Cohesion: 0.14
Nodes (21): MailboxController, parse(), AnyUser, Body, Controller, Get, HttpCode, Inject (+13 more)

### Community 22 - "Community 22"
Cohesion: 0.05
Nodes (39): scripts, corpus:argus, db:migrate, db:reset, db:seed, details:labels, dev, dev:api (+31 more)

### Community 23 - "Community 23"
Cohesion: 0.06
Nodes (32): DOC_FAMILIES, DOC_ISSUER, DOC_STAGE_ANCHOR, DOC_TYPES, DocFamily, DocType, PartyRole, Requirement (+24 more)

### Community 24 - "Community 24"
Cohesion: 0.07
Nodes (10): connectorContract(), ContractHarness, envBefore, recover(), setup(), shipment(), stops, MailConnector (+2 more)

### Community 25 - "Community 25"
Cohesion: 0.13
Nodes (24): attachmentKey(), attachmentRefs(), MB(), mimeOf(), SendController, Body, Controller, Get (+16 more)

### Community 26 - "Community 26"
Cohesion: 0.14
Nodes (28): ServerSettings, ForbiddenMailboxWrite, findSentFolder(), ImapOptions, str(), allowImapSending(), body(), FAILURES_BEFORE_RECONNECT (+20 more)

### Community 27 - "Community 27"
Cohesion: 0.08
Nodes (26): visionImages(), clamp(), Geometry, ImageOcr, ImageOcrOptions, isRtl(), lineBBox(), OcrCassetteMissing (+18 more)

### Community 28 - "Community 28"
Cohesion: 0.12
Nodes (29): c, CA_FILE, compose(), COMPOSE_FILE, composeOrDie(), containerState(), CRED_FILE, DMS_CONFIG (+21 more)

### Community 29 - "Community 29"
Cohesion: 0.06
Nodes (25): compilerOptions, experimentalDecorators, extends, include, ../../tsconfig.base.json, compilerOptions, experimentalDecorators, extends (+17 more)

### Community 30 - "Community 30"
Cohesion: 0.18
Nodes (16): ShipmentsController, Body, Controller, Delete, Get, HttpCode, Inject, Need (+8 more)

### Community 31 - "Community 31"
Cohesion: 0.11
Nodes (30): MARSA App Icon (teal M mark), Booking Confirmation, Certificate of Origin, Commercial Invoice, Container/Seal Numbers, Customs Declaration, Deadlines and Cutoffs, MARSA Shipping Document Flow Diagram (+22 more)

### Community 32 - "Community 32"
Cohesion: 0.07
Nodes (4): AttachmentRef, DraftInput, PreparedMessage, SentRow

### Community 33 - "Community 33"
Cohesion: 0.09
Nodes (24): clearSessionCookies(), CSRF_COOKIE(), PROD(), RateLimiter, SESSION_COOKIE(), setSessionCookies(), AnyUser(), AcceptInvite (+16 more)

### Community 34 - "Community 34"
Cohesion: 0.10
Nodes (25): RFC-5530, RFC-6154, RFC-822, RFC-9051, Preset, assertImapCommandAllowed(), CommandContext, extraCa() (+17 more)

### Community 35 - "Community 35"
Cohesion: 0.17
Nodes (5): ImapClient, MailProblem, openImap(), quoteImap(), tokenize()

### Community 36 - "Community 36"
Cohesion: 0.09
Nodes (14): Job, JobQueue, LlmCallMeta, LlmClassification, LlmConfidence, LlmOtherDetail, MalwareScanner, ObjectStore (+6 more)

### Community 37 - "Community 37"
Cohesion: 0.14
Nodes (15): checkState(), exchangeCode(), Gmail, GmailMessageRef, googleMissing(), HistoryExpired, READ_SCOPES, ReconnectNeeded (+7 more)

### Community 38 - "Community 38"
Cohesion: 0.22
Nodes (14): authHttpError(), AuthController, meta(), parse(), AnyUser, Body, Controller, Get (+6 more)

### Community 39 - "Community 39"
Cohesion: 0.19
Nodes (20): ReviewDocument(), ReviewDone(), ReviewPage(), Chip(), ReviewItemData, doneHref(), ids(), itemHref() (+12 more)

### Community 40 - "Community 40"
Cohesion: 0.17
Nodes (19): S, ShipmentActions(), save(), ShipmentCreate(), create(), save(), EMPTY_SHIPMENT, nul() (+11 more)

### Community 41 - "Community 41"
Cohesion: 0.11
Nodes (17): withoutTenant(), Rule, createDeps(), llmFromEnv(), OCR_CASSETTE_DIR, OCR_ENGINES, ocrFromEnv(), packageRoot (+9 more)

### Community 42 - "Community 42"
Cohesion: 0.13
Nodes (23): addExpectedDocument(), createShipment(), deleteShipment(), EDITABLE, RECHECK, removeExpectedDocument(), setShipmentArchived(), ShipmentError (+15 more)

### Community 43 - "Community 43"
Cohesion: 0.16
Nodes (12): CassetteLlmProvider, CassetteMissing, CassetteVisionReader, LlmMode, CLASSIFY_PROMPT_VERSION, PROMPT_VERSION, VISION_PROMPT_VERSION, renderLayoutForModel() (+4 more)

### Community 44 - "Community 44"
Cohesion: 0.10
Nodes (22): SERVER, api(), check(), devCreds(), dovecot(), fillConnectForm(), inboxValidity(), LOG_FILE (+14 more)

### Community 45 - "Community 45"
Cohesion: 0.11
Nodes (22): Invite, NewService, UserPatch, can(), canRestoreDeleted(), DEFAULT_SCOPE, Grant, isSeniorTo() (+14 more)

### Community 46 - "Community 46"
Cohesion: 0.12
Nodes (21): BillOfLadingCues, BL_LABELS, CLASSIFIABLE, Classification, ClassificationDecision, ClassificationReport, CLASSIFY_THRESHOLD, classifyDocument() (+13 more)

### Community 47 - "Community 47"
Cohesion: 0.08
Nodes (23): ArchiveShipment, Country, CreateShipment, DraftApprove, ExpectedDocument, ExtractionV2, FindingComment, FindingHandling (+15 more)

### Community 48 - "Community 48"
Cohesion: 0.12
Nodes (16): AuditPage(), Entry, TeamPage(), connect(), Mailbox(), FeatureSwitches(), MailboxAdmin(), MailboxRow (+8 more)

### Community 49 - "Community 49"
Cohesion: 0.13
Nodes (16): pdfBytes, Tx, Viewer, actorNames(), audit(), auditEntries(), AuditInput, Entitlements (+8 more)

### Community 50 - "Community 50"
Cohesion: 0.13
Nodes (22): alnum(), cacheDir, callEngine(), Engine, ENGINES, healthy(), hostCpu(), levenshteinWithin1() (+14 more)

### Community 51 - "Community 51"
Cohesion: 0.22
Nodes (13): filesOf(), LifecycleController, parse(), Body, Controller, Get, HttpCode, Inject (+5 more)

### Community 52 - "Community 52"
Cohesion: 0.17
Nodes (15): PeopleController, Body, Controller, Get, HttpCode, Inject, Param, Post (+7 more)

### Community 53 - "Community 53"
Cohesion: 0.18
Nodes (12): LayoutDoc, LlmProvider, LlmResult, LlmStructuredOutput, StructureSpec, ClassifyZ, ClaudeLlmProvider, ClaudeOptions (+4 more)

### Community 54 - "Community 54"
Cohesion: 0.09
Nodes (21): dependencies, @anthropic-ai/sdk, @aws-sdk/client-s3, bullmq, @marsa/db, @marsa/kernel, @napi-rs/canvas, pdfjs-dist (+13 more)

### Community 55 - "Community 55"
Cohesion: 0.10
Nodes (20): @marsa/module-consistency, devDependencies, selfsigned, smtp-server, @types/nodemailer, @types/smtp-server, exports, ./send (+12 more)

### Community 56 - "Community 56"
Cohesion: 0.20
Nodes (14): TrackingController, Body, Controller, Get, HttpCode, Inject, Need, Param (+6 more)

### Community 57 - "Community 57"
Cohesion: 0.15
Nodes (16): addDocument(), arrive(), newShipment(), setup(), W(), decideReplacement(), documentNumberOf(), NUMBER_PATHS (+8 more)

### Community 58 - "Community 58"
Cohesion: 0.13
Nodes (20): add(), RFC-6186, RFC-8314, baseDomain(), classifyMx(), Detection, detectMailHost(), GOOGLE (+12 more)

### Community 59 - "Community 59"
Cohesion: 0.13
Nodes (21): Document type glossary (commercial invoice, packing list, bill of lading, certificate of origin, booking confirmation), Document upload dropzone (files, photo, .eml/.msg, auto type detection), Four-step first shipment flow (add shipment, add documents, MARSA checks, read and send), MARSA never sends a message by itself, Guided First Shipment - Add Documents (desktop), Guided First Shipment - Add Documents (mobile), Review item kinds: Confirm values, Document type, Sandbox mode banner (messages go to you) (+13 more)

### Community 60 - "Community 60"
Cohesion: 0.20
Nodes (12): messagesOnly(), TeamController, Body, Controller, Get, HttpCode, Inject, Param (+4 more)

### Community 61 - "Community 61"
Cohesion: 0.26
Nodes (11): ImapMailboxController, parse(), problem(), AnyUser, Body, Controller, HttpCode, Inject (+3 more)

### Community 62 - "Community 62"
Cohesion: 0.11
Nodes (20): Competitive position — CargoWise, Expedock, Shipamax, Traydstream, Deadline structure — booking/DG/SI/VGM/CY cutoffs, Risk #1: false positives — extraction errors ARE the output, Follow-up engine — scheduler owns clock, model owns words, human owns commitment, Agent vs NVOCC forwarder legal postures, 60-75% first-presentation LC rejection rate (ICC), MARSA — Product & Industry Document (v2.0), Where the money leaks — amendment fees, customs fines, demurrage, LC rejection (+12 more)

### Community 63 - "Community 63"
Cohesion: 0.19
Nodes (13): flatten(), fromAuthenticationFailed(), hashMessageId(), ids(), MailAttachment, MsgReaderClass, MsgReaderInstance, normaliseAddress() (+5 more)

### Community 64 - "Community 64"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 65 - "Community 65"
Cohesion: 0.11
Nodes (18): dependencies, luxon, @marsa/db, yaml, zod, devDependencies, @types/luxon, exports (+10 more)

### Community 66 - "Community 66"
Cohesion: 0.11
Nodes (16): args, cap, dir, groups, kindTotals, llm, md, mimeOf (+8 more)

### Community 67 - "Community 67"
Cohesion: 0.19
Nodes (12): { DatabaseSync }, DEFAULT_DB, emptyToNull(), lookupTariffLine(), normaliseTariffCode(), Row, TARIFF_NOT_FOUND_MESSAGE, TariffLineFound (+4 more)

### Community 68 - "Community 68"
Cohesion: 0.14
Nodes (14): api(), errors, F, one(), open(), ownerApi(), pg(), PL_LINES (+6 more)

### Community 69 - "Community 69"
Cohesion: 0.11
Nodes (17): devDependencies, @types/express, @types/multer, @marsa/module-tracking, zod, name, private, scripts (+9 more)

### Community 70 - "Community 70"
Cohesion: 0.11
Nodes (17): @marsa/module-requirements, devDependencies, @napi-rs/canvas, pg, sharp, @types/luxon, @types/pg, exports (+9 more)

### Community 71 - "Community 71"
Cohesion: 0.11
Nodes (17): @marsa/platform, dependencies, bullmq, @marsa/access, @marsa/db, @marsa/mail, @marsa/module-consistency, @marsa/platform (+9 more)

### Community 72 - "Community 72"
Cohesion: 0.14
Nodes (15): pathMatches(), RETRYABLE_EXTRACTION_TASK, docName(), DraftContext, draftMessage(), Evidence, FIELD_NOUN, FindingLike (+7 more)

### Community 73 - "Community 73"
Cohesion: 0.12
Nodes (17): dependencies, bullmq, @marsa/access, @marsa/db, @marsa/kernel, @marsa/mail, @marsa/module-consistency, @marsa/module-requirements (+9 more)

### Community 74 - "Community 74"
Cohesion: 0.12
Nodes (16): @marsa/access, dependencies, @marsa/access, @marsa/db, @marsa/kernel, @marsa/module-consistency, @marsa/platform, pg (+8 more)

### Community 75 - "Community 75"
Cohesion: 0.12
Nodes (14): engines, node, name, packageManager, private, type, concurrently, eslint (+6 more)

### Community 76 - "Community 76"
Cohesion: 0.18
Nodes (17): assertion table (central L1 store), canonical_value projection & field_precedence, L0 Artifacts / L1 Assertions / L2 Projection data model, DCSA Bill of Lading 3.0 standard, Three-level dedup & document families, field_def field registry, Stable finding identity (anti-flapping finding_key), lineage_edge graph (fan-in/fan-out) (+9 more)

### Community 77 - "Community 77"
Cohesion: 0.17
Nodes (13): LayoutBlock, OTHER_DETAILS_KEY, MAX_OTHER_DETAILS, layout, defFor(), extractionJsonSchema(), extractionValidator(), FIELD_VALUE_JSON (+5 more)

### Community 78 - "Community 78"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, esModuleInterop, exactOptionalPropertyTypes, experimentalDecorators, isolatedModules, lib, module (+8 more)

### Community 79 - "Community 79"
Cohesion: 0.12
Nodes (15): @marsa/db, @marsa/kernel, dependencies, @marsa/db, @marsa/kernel, devDependencies, @types/pg, exports (+7 more)

### Community 80 - "Community 80"
Cohesion: 0.14
Nodes (16): Scanned Bill of Lading GPUSHMDA2600191 (Globelink), Argus Middle East W.L.L (consignee/notify, Doha), Bill of Lading (document type), Original B/L surrendered in Seoul (telex release, 0 originals), Cargo: 1 pallet motor vehicle parts KAPAS-5004, 171 kg, 2.141 CBM, Container KOCU4905694 / Seal 25H0346971 / 40HC (CFS/CFS LCL), Freight Collect, payable at destination; NVD (no value declared), Globelink Korea Co. Ltd (signing agent) (+8 more)

### Community 81 - "Community 81"
Cohesion: 0.18
Nodes (10): DeadlineKind, LocalDateTime, ReferenceData, ApplyIssue, applyToShipment(), DEADLINE_SOURCES, DeadlineSource, placeZone() (+2 more)

### Community 82 - "Community 82"
Cohesion: 0.18
Nodes (13): Activity, arrivesIn(), DEFAULT_TZ, docName(), Evidence, FindingRow, fmtDate(), homeData() (+5 more)

### Community 83 - "Community 83"
Cohesion: 0.18
Nodes (14): alertArrivalMoved(), DEFAULT_ALERT_HOURS, hours(), Leg, LegInput, listLegs(), refreshShipment(), rowToLeg() (+6 more)

### Community 84 - "Community 84"
Cohesion: 0.15
Nodes (5): isMissing(), MemoryObjectStore, ObjectMissing, S3ObjectStore, @aws-sdk/client-s3

### Community 85 - "Community 85"
Cohesion: 0.16
Nodes (10): results, credentials(), args, login, pages, ROUTES, signIn(), widths (+2 more)

### Community 86 - "Community 86"
Cohesion: 0.17
Nodes (11): api(), context(), errors, md, one(), open(), pg(), results (+3 more)

### Community 87 - "Community 87"
Cohesion: 0.24
Nodes (9): meFor(), HomeController, AnyUser, Controller, Get, Inject, Need, Req (+1 more)

### Community 88 - "Community 88"
Cohesion: 0.16
Nodes (15): docker-compose local dev stack (marsa-qatar), redis 7.4.1 service, LocalStack S3 service, Vessel tracking options, pnpm workspace, HS plausibility rule type (not yet in spec), kernel package, MARSA Module 3: Document Consistency & Chase Engine (+7 more)

### Community 89 - "Community 89"
Cohesion: 0.17
Nodes (15): Scanned Maersk Bill of Lading SSOF090406718 (scan-9494), Agencia de Aduanas Siacomex Ltda (Customs Broker, Release Contact), Alejead Pc S.A.S (Consignee / Notify Party), Bill of Lading (Port to Port Shipment), B/L No. SSOF090406718, Cargo: 500 x 15.6in laptops, 500 pkgs, 1650 kg, 10.2 m3, Container CSQU3054383 (20' Dry), Governing Law: Hong Kong SAR (+7 more)

### Community 90 - "Community 90"
Cohesion: 0.34
Nodes (9): FindingsController, Body, Controller, HttpCode, Inject, Need, Param, Post (+1 more)

### Community 91 - "Community 91"
Cohesion: 0.16
Nodes (12): sync(), sync(), clear(), mailCfg, purgeDeleted(), queue, selected, sweep() (+4 more)

### Community 92 - "Community 92"
Cohesion: 0.18
Nodes (14): Scanned Bill of Lading SSOF090406718 (Arjes, Paita to Manzanillo), Agencia de Aduanas Grupo Ei Manzanillo (Customs Broker / Release Contact), Arjes Sport Is Life (Shipper, Piura, Peru), Bill of Lading No. SSOF090406718, 20ft Steel Dry Cargo Container CSQU3043286, Vessel/Voyage CSCL LE HAVRE/0025W, Terms of Sale: FOB (2021), High Impact (Consignee/Notify Party, Mexico) (+6 more)

### Community 93 - "Community 93"
Cohesion: 0.14
Nodes (13): dependencies, pg, devDependencies, @types/pg, exports, ./env, pg, name (+5 more)

### Community 94 - "Community 94"
Cohesion: 0.18
Nodes (13): CI check job, CI step: tenant isolation / RLS / audit tests, LLM_MODE=cassette (CI never calls a model), CI step: module boundaries (check-boundaries.mjs), postgres 16.6 service, Side effects only at edges (connectors in, dispatch out), Replay harness & marsa diff-rulesets, Retroactive audit (sales motion) (+5 more)

### Community 95 - "Community 95"
Cohesion: 0.18
Nodes (10): MailDropController, Controller, Get, Inject, Param, Post, Req, UploadedFile (+2 more)

### Community 96 - "Community 96"
Cohesion: 0.26
Nodes (13): docker-compose dev stack, MAIL_TOKEN_KEY, Google OAuth mailbox setup, Sandbox sending mode, Docs index, Data files not in git, Running locally guide, .local-credentials seeded accounts (+5 more)

### Community 97 - "Community 97"
Cohesion: 0.15
Nodes (12): dependencies, @marsa/db, @marsa/kernel, @node-rs/argon2, exports, name, private, scripts (+4 more)

### Community 98 - "Community 98"
Cohesion: 0.26
Nodes (8): Public(), SystemController, Controller, Get, body(), ok, openApiDocument(), zod-to-json-schema

### Community 99 - "Community 99"
Cohesion: 0.20
Nodes (6): AisMessage, LiveTracking(), NAV_STATUS, Vessel, VesselMap(), leaflet

### Community 100 - "Community 100"
Cohesion: 0.21
Nodes (7): how(), People(), PeopleData, Sidebar(), UserMenu(), ROLE_NAME, Me

### Community 101 - "Community 101"
Cohesion: 0.17
Nodes (11): name, private, type, version, @fontsource/figtree, pdfjs-dist, react-dom, server-only (+3 more)

### Community 102 - "Community 102"
Cohesion: 0.21
Nodes (12): Next slice: scanned-document OCR, then the demo-shaped UI, Dual read: Haiku vision cross-check, Three-layer fault checking, Haiku-class extraction model, LLM as locator (D-07), OCR bake-off (single engine), OcrProvider port (packages/kernel/src/ports.ts), PaddleOCR PP-OCRv5 self-hosted sidecar (+4 more)

### Community 103 - "Community 103"
Cohesion: 0.21
Nodes (12): UI, login, roles and per-shipment visibility: Phase 0 findings, Duplicate upload handling, Email not ingested (Phase 0), Home screen: Needs you / Waiting on others / All good, Leak map L1-L21, Per-shipment visibility (shipment_scope all|assigned), Purge archived shipments, Phase 0 questions Q1-Q8 with defaults (+4 more)

### Community 104 - "Community 104"
Cohesion: 0.17
Nodes (12): D-07 No temperature 0: LLM as verbatim locator citing block ids, D-08 Data residency for the LLM (open), LLM cassettes, arabic_PP-OCRv5_mobile_rec model, Field-level OCR scoring (presence of printed value, 'near' misses), OCR bake-off, PaddleOCR 3.7 PP-OCRv5 (server det + mobile rec), preprocessImage() (image-preprocess.ts) (+4 more)

### Community 105 - "Community 105"
Cohesion: 0.17
Nodes (12): Cross-document mismatch check (booking vs packing list), Needs you section (problem cards with actions), MARSA never sends a message by itself (human presses Send), No open problems section, Low-confidence OCR values needing human check, New here? 2-minute tour card, Sandbox banner (messages go to you), Today page (desktop, Owner) (+4 more)

### Community 106 - "Community 106"
Cohesion: 0.17
Nodes (8): ca, implicit, noAuth, noTls, plain, results, targets, wrong

### Community 107 - "Community 107"
Cohesion: 0.20
Nodes (9): blank, ConnectImap(), choose(), detect(), Detection, Security, Settings, SOURCE (+1 more)

### Community 108 - "Community 108"
Cohesion: 0.18
Nodes (11): Confidence is not validity (D-04), Decisions log - Phase 1, Findings close only on positive now-agrees (D-05), LLM data residency (D-08, open), No temperature 0 determinism (D-07), Per-tenant dedupe and extraction cache (D-02), Rule catalogue R1-R8 and P1 (D-01), Pre-deploy checklist (+3 more)

### Community 109 - "Community 109"
Cohesion: 0.22
Nodes (11): AOF Cargo Logistics Co., Ltd. (carrier / MTO), Multimodal Transport Bill of Lading TPEIC023930390 (scan fixture), Cargo: Copper Clad Laminates Offcut, 17 pallets, 24,914 kg, 25 CBM, HSN 74102100, Container TEMU5140122 (20GP, seal TW354114A, CY/CY), Delivery agent (Noida, India), Freight terms: Freight Collect, payable at destination, as arranged; 3 originals; issued Taipei Aug 14 2023, HSN tariff code 74102100, Lu San Chiau International Co., Ltd. (shipper) (+3 more)

### Community 110 - "Community 110"
Cohesion: 0.18
Nodes (11): devDependencies, concurrently, eslint, @eslint/js, playwright-core, pm2, tsx, @types/node (+3 more)

### Community 111 - "Community 111"
Cohesion: 0.27
Nodes (7): buildChecklist(), Checklist, ChecklistDoc, ChecklistRow, ChecklistState, documentState(), sourceOf()

### Community 112 - "Community 112"
Cohesion: 0.35
Nodes (10): applyDualRead(), cap(), compareOne(), DualReadMissing, DualReadOutcome, dualReadPaths(), escape(), norm() (+2 more)

### Community 113 - "Community 113"
Cohesion: 0.18
Nodes (9): AisMessage, AISSTREAM_URL, watchVessels(), WHOLE_WORLD, ContainerRef, Milestone, track(), TrackResult (+1 more)

### Community 114 - "Community 114"
Cohesion: 0.27
Nodes (6): PaddleOCR, Handler, ocr(), pipeline(), BaseHTTPRequestHandler, PaddleOCR sidecar. See services/ocr/README.md for the contract. PADDLE_TIER…

### Community 115 - "Community 115"
Cohesion: 0.25
Nodes (6): Handler, ocr(), osd_rotation(), BaseHTTPRequestHandler, Tesseract sidecar. See services/ocr/README.md for the contract., Degrees clockwise to rotate the image upright, from Tesseract's OSD. 0 when OSD…

### Community 116 - "Community 116"
Cohesion: 0.36
Nodes (6): BBox, clampZ(), PdfViewer(), BROWSER_IMAGES, PreviewKind, previewProblem()

### Community 117 - "Community 117"
Cohesion: 0.31
Nodes (10): Slice 3: shipment view matching marsa-demo.html, MARSA demo: animated shipment file mockup, Cut-off strip (SI, VGM, CY gate-in, Customs), Dark left rail with open files list, Documents received tray, Draft chase message card, Finding card: package count does not match (460 vs 480), 20-second animated demo script (+2 more)

### Community 118 - "Community 118"
Cohesion: 0.29
Nodes (10): Rule tolerance overrides (R2, R6, R8) in Settings, R1.consignee_name: Consignee name consistent across documents, Normalisation profile: commercial, Rule type: field_compare, R2.package_count: Package count consistent across documents, Normalisation profile: numeric, R3.shipper_name: Shipper name consistent across documents, R6.gross_weight: Gross weight consistent across documents (+2 more)

### Community 119 - "Community 119"
Cohesion: 0.22
Nodes (10): What I need from you (manual setup steps), Google sign-in for mailboxes (Gmail API, OAuth), Sandbox mode (sends only to Owner address), Zoho / IMAP mailbox setup, Connect a mailbox: browser check, Mailbox presets (Zoho personal, paid, region, other), Mailtest docker-compose (docker-mailserver, Roundcube), Mail test module guide (+2 more)

### Community 120 - "Community 120"
Cohesion: 0.20
Nodes (10): Extractor Protocol, Extraction confidence vs false-positive ceiling (τ_surface/τ_ignore), Stable finding identity (finding_key, anti-flapping), Hallucination guard (reject values not literally in source text), Hybrid text-layer-first extraction, Jev closed-set classifier (TypeSafe API) for classify/replies, Pipeline modules (connectors→intake→classify→extract→normalise→resolve→project→rules→findings→scheduler→compose→dispatch), Party identity resolution (normalise, block & score, alias table) (+2 more)

### Community 121 - "Community 121"
Cohesion: 0.20
Nodes (9): playwright-core, nodemailer, dependencies, nodemailer, playwright-core, description, name, private (+1 more)

### Community 122 - "Community 122"
Cohesion: 0.20
Nodes (9): dependencies, @marsa/kernel, exports, name, private, scripts, typecheck, type (+1 more)

### Community 123 - "Community 123"
Cohesion: 0.29
Nodes (5): FakeProvider, LegQuery, LegUpdate, ManualProvider, TrackingProvider

### Community 124 - "Community 124"
Cohesion: 0.29
Nodes (8): resolveAddress(), a, doc1, PIXEL, send(), sent, slug(), sendMail()

### Community 125 - "Community 125"
Cohesion: 0.22
Nodes (9): Nothing printed on a document is lost (D-30), Document field catalogue, Bill of lading (house and master), Repeating groups, Extraction v2 evaluation plan, TypeSafe System One (Jev) evaluation, State of documents, DOC_FIELDS extraction per document type (+1 more)

### Community 126 - "Community 126"
Cohesion: 0.47
Nodes (9): MARSA UI: doc consistency prototype, acceptFinding(), createShipment(), render() hash router, runExtraction(), viewShipment(), viewShipments(), viewToday() (+1 more)

### Community 127 - "Community 127"
Cohesion: 0.25
Nodes (9): Bill of Lading 46546789WD (B/L Case No. 1, scanned original), Cargo: 1 container EWLU 4586323, multipurpose copying machines + spare parts, GW 2,500 kg, Carrier: East West Lines (signed by XYZ Company as Agents), Consignee: To order of Shipper, blank endorsed (negotiable B/L), Notify Party: Good Company Ltd. (Sofia, Bulgaria), Pro-forma invoice dated 10.07.2011 (referenced), Routing: CFS Yokohama / Yokohama Port -> Singapore (transhipment) -> Burgas, vessel Victoria V-052, Shipped on board, Freight Paid, 3 originals issued Yokohama 9 Sep 2011 (+1 more)

### Community 128 - "Community 128"
Cohesion: 0.22
Nodes (7): CARGO_TOTALS, EXTRACTION_SCHEMA_VERSION, FieldPath, ListFieldDef, PARTIES, ScalarFieldDef, VOYAGE

### Community 130 - "Community 130"
Cohesion: 0.22
Nodes (9): dependencies, luxon, @marsa/db, @marsa/kernel, @marsa/module-requirements, @marsa/module-tracking, @marsa/platform, yaml (+1 more)

### Community 131 - "Community 131"
Cohesion: 0.25
Nodes (9): R4.hs_code: HS codes consistent across documents, hs_format verifier, Normalisation profile: hs_prefix, Rule type: set_compare, R5.container_numbers: Container numbers consistent across documents, Normalisation profile: numeric_text, R7.container_check_digit: Container number passes ISO 6346, ISO 6346 verifier (+1 more)

### Community 132 - "Community 132"
Cohesion: 0.25
Nodes (8): inServer(), add, before, del, [local, domain], pw, user, validity()

### Community 133 - "Community 133"
Cohesion: 0.25
Nodes (8): CI step: golden corpus gate (Argus lifecycle), OCR sidecars (tesseract, paddle server/mobile), Versioned calendar data (Ramadan maintained, not computed), deadline table (UTC + local raw + source tz), Week 0 Phase 0 cut-off accuracy gate (≥95%), Argus corpus (primary acceptance), Clean-PDF corpora don't measure real-world OCR, Synthetic corpus (rule regression)

### Community 134 - "Community 134"
Cohesion: 0.25
Nodes (6): AuditController, Controller, Get, Inject, Query, Req

### Community 135 - "Community 135"
Cohesion: 0.29
Nodes (5): all, PKG, root, sources(), text

### Community 136 - "Community 136"
Cohesion: 0.39
Nodes (5): forward(), publicOrigin(), config, middleware(), PUBLIC

### Community 137 - "Community 137"
Cohesion: 0.25
Nodes (8): dependencies, @fontsource/figtree, leaflet, next, pdfjs-dist, react, react-dom, server-only

### Community 138 - "Community 138"
Cohesion: 0.32
Nodes (8): amounts.view permission, UI, login, roles and per-shipment visibility: Phase 1 plan, Migration 0006_auth.sql, Additive forward-only migrations with down scripts, can(principal, permission, resource) deny-by-default, Last-Owner protection trigger, 12 permissions (shipment.view ... records.purge), Six roles (Owner, Manager, Sales manager, Documentation, Finance, Viewer)

### Community 139 - "Community 139"
Cohesion: 0.25
Nodes (8): UI clean-up: browser checks, Guided review flow (confirm, correct, skip for now), R9.hs_code_format rule, Format-only HS check, runs after confirmation, Argus Middle East LCL lifecycle corpus, Anchor B/L GPUSHMDA2600191 (ground truth), Synthetic corpus answer key (12 planted discrepancies), MARSA synthetic test corpus (127 PDFs, 9 shipments)

### Community 140 - "Community 140"
Cohesion: 0.25
Nodes (8): C1 Never issue/release/file, C4 Precision over recall, C5 Deterministic code owns the clock, C6 Verifiers return cannot_verify, C7 Tenant isolation in database, C8 Qatar/Gulf data residency, Core pipeline: ingest, extract, verify, reconcile, chase, Module 3 production build spec

### Community 141 - "Community 141"
Cohesion: 0.29
Nodes (8): registry/cost_refs.yaml, finding & finding_episode tables, R15 document_vs_deadline, R3 vgm_consistency (method-conditional), RuleOutcome status (not_applicable/waiting/blocked_missing/pass/fail/indeterminate), IMO SOLAS VI/2 & MSC.1/Circ.1475 VGM guidance, registry/tolerances.yaml, cargo.vgm_method field (method_1|method_2|unknown)

### Community 142 - "Community 142"
Cohesion: 0.25
Nodes (8): dependencies, @kenjiuno/msgreader, @marsa/access, @marsa/db, @marsa/kernel, @marsa/module-consistency, nodemailer, postal-mime

### Community 144 - "Community 144"
Cohesion: 0.25
Nodes (4): pages, results, rounds, sessions

### Community 145 - "Community 145"
Cohesion: 0.33
Nodes (7): R15 — Every document vs the file's deadlines, R1 — Shipping instruction to carrier's draft B/L (zero tolerance), R3 — Packing list/booking to VGM declaration (tare+cargo vs VGM, ±5% SOLAS claim), Reconciliation matrix R1-R15 (document pairs, fields, tolerances), rules/R15.yaml — document_vs_deadline, rules/R3.yaml — vgm_consistency (conditional on vgm_method), v1.1 correction: VGM Method 1 vs Method 2 (R3 conditional logic)

### Community 146 - "Community 146"
Cohesion: 0.43
Nodes (4): assertMayMessage(), OutboundBlocked, OutboundSubject, ok

### Community 148 - "Community 148"
Cohesion: 0.33
Nodes (4): clamp(), loadPdf(), pdfjsRoot, require

### Community 149 - "Community 149"
Cohesion: 0.38
Nodes (6): check(), MODULES, ownerOf(), root, violations, walk()

### Community 150 - "Community 150"
Cohesion: 0.33
Nodes (4): mayEver(), PermissionGuard, Inject, Injectable

### Community 151 - "Community 151"
Cohesion: 0.40
Nodes (4): FETCH_ALLOWED, rel(), sources, web

### Community 152 - "Community 152"
Cohesion: 0.33
Nodes (6): Argon2id password hashing (@node-rs/argon2), CSRF double-submit token + Origin check, Single-use hashed invite/reset links, Lockout: 5 failures -> 15 minutes, Login (S2): self-hosted, no SaaS, Session cookie (32-byte token, SHA-256 stored, 12h idle/7d)

### Community 153 - "Community 153"
Cohesion: 0.40
Nodes (5): checkContainerNumber(), ContainerCheck, iso6346CheckDigit(), LETTER_VALUE, container()

### Community 155 - "Community 155"
Cohesion: 0.33
Nodes (4): args, base, out, suffix

### Community 156 - "Community 156"
Cohesion: 0.40
Nodes (4): RequirementsController, Controller, Get, Param

### Community 157 - "Community 157"
Cohesion: 0.40
Nodes (5): scripts, build, dev, start, typecheck

### Community 158 - "Community 158"
Cohesion: 0.60
Nodes (5): Admin-reset access (no self-service account recovery beyond forgot password), Sign-in Screen (desktop 1360), Sign-in Value Proposition Panel (reads docs, flags mismatches, writes chase messages), Sign-in Screen (mobile 390): value panel stacked above sign-in card, Stacked mobile sign-in layout (dark brand panel on top, form card below)

### Community 159 - "Community 159"
Cohesion: 0.40
Nodes (5): Browser checks: documents, review job, checklist, tracking, Extraction v2 switch, Synthetic documents for extraction v2 tests, Model response stubs (stubs/*.json), Simulated noisy/skew/blur scans

### Community 161 - "Community 161"
Cohesion: 0.40
Nodes (3): COLS, rows, SITUATIONS

### Community 164 - "Community 164"
Cohesion: 0.60
Nodes (4): ensureCerts(), writeCaConf(), CERT_DIR, openssl()

### Community 165 - "Community 165"
Cohesion: 0.50
Nodes (4): env, procs, stop(), REPO_ROOT

### Community 166 - "Community 166"
Cohesion: 0.50
Nodes (3): AuthGuard, Inject, Injectable

### Community 167 - "Community 167"
Cohesion: 0.50
Nodes (4): devDependencies, @types/leaflet, @types/react, @types/react-dom

### Community 169 - "Community 169"
Cohesion: 0.50
Nodes (4): Build progress (UI, login, roles, visibility, email, sending), Email read-only, MARSA never sends by itself (D-29), Per-person shipment visibility in Postgres (D-27), Zoho and IMAP mailbox setup

### Community 172 - "Community 172"
Cohesion: 0.67
Nodes (3): D-04 Extraction confidence and validity are separate signals, R5.container_numbers (set_compare), R7.container_check_digit (format, iso6346)

### Community 173 - "Community 173"
Cohesion: 0.67
Nodes (3): D-24 Settings and purge lack access control (open), Purge of archived shipments (purge_record), rule_override per-tenant tolerance overrides

## Ambiguous Edges - Review These
- `Week 0 Phase 0 cut-off accuracy gate (≥95%)` → `Argus corpus (primary acceptance)`  [AMBIGUOUS]
  README.md · relation: conceptually_related_to
- `render() hash router` → `runExtraction()`  [AMBIGUOUS]
  docs/design/marsa-ui.html · relation: calls

## Knowledge Gaps
- **985 isolated node(s):** `FakeMessage`, `RasterPage`, `DocumentVerifierResult`, `VerificationOutcome`, `VerifierSource` (+980 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1394 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **45 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What is the exact relationship between `Week 0 Phase 0 cut-off accuracy gate (≥95%)` and `Argus corpus (primary acceptance)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **What is the exact relationship between `render() hash router` and `runExtraction()`?**
  _Edge tagged AMBIGUOUS (relation: calls) - confidence is low._
- **Why does `vitest` connect `Community 0` to `Community 3`, `Community 4`, `Community 5`, `Community 6`, `Community 135`, `Community 8`, `Community 10`, `Community 13`, `Community 14`, `Community 15`, `Community 16`, `Community 18`, `Community 19`, `Community 146`, `Community 20`, `Community 151`, `Community 24`, `Community 161`, `Community 39`, `Community 168`, `Community 46`, `Community 49`, `Community 57`, `Community 63`, `Community 67`, `Community 75`, `Community 77`, `Community 111`, `Community 116`?**
  _High betweenness centrality (0.215) - this node is a cross-community bridge._
- **Why does `react` connect `Community 7` to `Community 1`, `Community 2`, `Community 99`, `Community 100`, `Community 101`, `Community 8`, `Community 40`, `Community 107`, `Community 15`, `Community 48`, `Community 19`, `Community 116`?**
  _High betweenness centrality (0.059) - this node is a cross-community bridge._
- **Why does `withTenant()` connect `Community 5` to `Community 0`, `Community 4`, `Community 134`, `Community 6`, `Community 10`, `Community 11`, `Community 12`, `Community 14`, `Community 17`, `Community 18`, `Community 147`, `Community 24`, `Community 26`, `Community 33`, `Community 42`, `Community 45`, `Community 49`, `Community 52`, `Community 57`, `Community 60`, `Community 63`, `Community 72`, `Community 82`, `Community 83`, `Community 95`?**
  _High betweenness centrality (0.043) - this node is a cross-community bridge._
- **What connects `FakeMessage`, `RasterPage`, `DocumentVerifierResult` to the rest of the system?**
  _985 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.05393000573723465 - nodes in this community are weakly interconnected._