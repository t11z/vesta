# Changelog

## [3.0.1](https://github.com/t11z/vesta/compare/v3.0.0...v3.0.1) (2026-12-25)


### Bug Fixes

* tell Ask vesta the agent's OS and the cleanup targets it may scan ([#455](https://github.com/t11z/vesta/issues/455)) ([0125f1b](https://github.com/t11z/vesta/commit/0125f1b1a20fefdbbbfc05a5aca27980c0aa7f4e))

## [3.0.0](https://github.com/t11z/vesta/compare/v2.10.0...v3.0.0) (2026-12-16)


### ⚠ BREAKING CHANGES

* a server started with any KENNY_* variable set exits with an error listing the variables to rename. Servers from before the rename can no longer fetch new agents, because releases no longer carry kenny-agent-* assets.
* the Discord bot, Discord account linking and the Discord alert webhook are gone. VESTA_DISCORD_* settings are ignored, except VESTA_DISCORD_MAX_TURNS_PER_TICKET, which is read as its new name VESTA_TICKET_MAX_TURNS (a stored override moves on startup).

### Features

* choose a steward's model from the provider's list ([#448](https://github.com/t11z/vesta/issues/448)) ([a033c27](https://github.com/t11z/vesta/commit/a033c27f4db5cdfd148875d4be2870e4446ee9f3))
* give the tray and /favicon.ico the vesta pulsar icon ([e2e12ad](https://github.com/t11z/vesta/commit/e2e12ad8bc4727954c618085a4273e7148dc493f))
* operators adjust shipped stewards; newer releases offered field by field ([#447](https://github.com/t11z/vesta/issues/447)) ([2403a29](https://github.com/t11z/vesta/commit/2403a29aae4598971093623039f48a192715af1f))
* per-steward safeguards, and every operator may build and allow stewards ([3b8948b](https://github.com/t11z/vesta/commit/3b8948b02e69d8ab94384aac93d578fae4c040f9))
* per-steward safeguards; operators build and allow stewards ([#446](https://github.com/t11z/vesta/issues/446)) ([3b8948b](https://github.com/t11z/vesta/commit/3b8948b02e69d8ab94384aac93d578fae4c040f9))
* remove the Discord surface ([#428](https://github.com/t11z/vesta/issues/428)) ([7f480b6](https://github.com/t11z/vesta/commit/7f480b68e5407939478b37c2e863b51a573af0b1))
* retire the KENNY_* fallback and the kenny-agent asset names ([#436](https://github.com/t11z/vesta/issues/436)) ([50fea36](https://github.com/t11z/vesta/commit/50fea36e65cb0a6bdcff3bba634203765c0cf44b))
* skills for stewards ([#445](https://github.com/t11z/vesta/issues/445)) ([3e69bf7](https://github.com/t11z/vesta/commit/3e69bf7d9510d3d15994e9229205d833a3145c93))
* talk to a steward in Ask vesta ([#449](https://github.com/t11z/vesta/issues/449)) ([2911da5](https://github.com/t11z/vesta/commit/2911da5ab44c41c3b0b26e9c6dda70da3112fedc))
* **tickets:** chat with vesta inside the ticket, decide gates inline ([82964be](https://github.com/t11z/vesta/commit/82964be355149699fd4573d9d8439fc29d0e859f))
* **tickets:** chat with vesta inside the ticket, decide gates inline ([2d58ea0](https://github.com/t11z/vesta/commit/2d58ea09827f883e019b6ed87daa81004c484f22))
* use the account's Gravatar instead of a picked avatar ([024bc0b](https://github.com/t11z/vesta/commit/024bc0bb978f2909710d474904f6dc973f3d9821))
* **web:** finish the move to Deep Field and give the console its motion ([92c8c67](https://github.com/t11z/vesta/commit/92c8c675975db18c3603e06a9b923f96251babed))
* **web:** give Modal an exit, a standard head and foot, and its own layer ([1224f5a](https://github.com/t11z/vesta/commit/1224f5ac9683d0a23e8497251a15aa8a48a3f100))
* **web:** give stewards their own page with send dialog and waiting recommendations ([#429](https://github.com/t11z/vesta/issues/429)) ([d82d602](https://github.com/t11z/vesta/commit/d82d602e74d7d70c22cff9080f27fae4eef3fc44))
* **web:** label the ticket chat mode Send and drop the bottom resolve button ([#440](https://github.com/t11z/vesta/issues/440)) ([9fdf5a5](https://github.com/t11z/vesta/commit/9fdf5a5708f7e216ef051af36cb8dcf0006c7d7f))
* **web:** label the ticket composer's chat mode Send and drop the bottom resolve button ([9fdf5a5](https://github.com/t11z/vesta/commit/9fdf5a5708f7e216ef051af36cb8dcf0006c7d7f))
* **web:** open a machine straight from its fleet card or row ([0c187a8](https://github.com/t11z/vesta/commit/0c187a8d6832f088e5f866c22bb845b982905824))
* **web:** read a ticket as one activity stream instead of three tabs ([#443](https://github.com/t11z/vesta/issues/443)) ([3bc200d](https://github.com/t11z/vesta/commit/3bc200d4500127a877dec8101073cd1883283ddc))
* **web:** reduce Today to verdict, KPIs and decisions ([#442](https://github.com/t11z/vesta/issues/442)) ([210ae65](https://github.com/t11z/vesta/commit/210ae6589ddd4faaf05bf10243e407c9144cd6e3))
* **web:** slide Ask vesta in from the right and switch the theme in one step ([a31198b](https://github.com/t11z/vesta/commit/a31198bfdf62c85a4833309ac13d2f84ef714612))


### Bug Fixes

* **agent:** bound fs_read and saturate file-size sums ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **build:** build the dashboard stage on the build host's platform ([#433](https://github.com/t11z/vesta/issues/433)) ([ee575c6](https://github.com/t11z/vesta/commit/ee575c61d722cda258d4341134b76f27cc0c0d1f))
* **fleet:** survive a non-list reliability.events in the fleet overview ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **protocol:** reject non-finite numbers in telemetry and log frames ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* reject non-finite float days in availability.parse_days ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **server:** keep agent update campaigns open for agents that are offline ([#439](https://github.com/t11z/vesta/issues/439)) ([f63cf1c](https://github.com/t11z/vesta/commit/f63cf1cc215b7e361cdcf7a9c690ab79c0941db3))
* **server:** let password managers fill the sign-in password ([#438](https://github.com/t11z/vesta/issues/438)) ([5bb5660](https://github.com/t11z/vesta/commit/5bb5660bdba031a084f8b13cb845119d7ece16cc))
* **server:** refuse telemetry whose collected_at is not an RFC 3339 instant ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **server:** stop the event classifier inventing impacts it has no evidence for ([#432](https://github.com/t11z/vesta/issues/432)) ([ed9c2f6](https://github.com/t11z/vesta/commit/ed9c2f6e209f106ddc8f972271df0b7d06298a52))
* **server:** survive malformed agent answers on the dashboard paths ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* survive non-finite event ids and overflowing fan samples ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **tickets:** clamp out-of-range ticket limits instead of returning 500 ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **tunnel:** drop binary WebSocket frames instead of raising KeyError ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **updates:** reject malformed campaign fields instead of 500 or arming auto-apply ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **webfilter:** reject a non-string timezone when building a window ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **webui:** reject wrongly typed user and ticket fields instead of returning 500 ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **webui:** return 400 for out-of-range ticket filters and non-list webfilter categories ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))
* **webui:** return 404/400 instead of 500 for non-string chat session_id and theme ([8a41612](https://github.com/t11z/vesta/commit/8a416126af12f74cee5083d99f100b7e3be175b9))

## [2.10.0](https://github.com/t11z/vesta/compare/v2.9.0...v2.10.0) (2026-12-08)


### Features

* **server:** put the sign-in pages on Deep Field with the core scene ([b79ea08](https://github.com/t11z/vesta/commit/b79ea08db9839585b1f6fb1500e987e8006b2211))
* **server:** put the sign-in pages on Deep Field with the core scene ([5df1ab3](https://github.com/t11z/vesta/commit/5df1ab33eb0abf3f56936d1c631cdd9b45d26e03))
* **web:** bring section modals, wizard and admin sections onto Deep Field ([0254232](https://github.com/t11z/vesta/commit/0254232f4ab1d9c87a7bdbf6bf1091a24487eb06))
* **web:** folder tabs as a shared component, first on the host page ([afb77a8](https://github.com/t11z/vesta/commit/afb77a844cf1240546daeecebf1eca18148332a4))
* **web:** folder tabs as a shared component, first on the host page ([166b17f](https://github.com/t11z/vesta/commit/166b17ffc58dd63aa1660a87f12f633d02131227))
* **web:** move alarm rules and the shell policy out of Admin into Rules ([d40468c](https://github.com/t11z/vesta/commit/d40468c62dc869a1b0b329b8b328c023c6784429))
* **web:** move alarm rules and the shell policy out of Admin into Rules ([300a66e](https://github.com/t11z/vesta/commit/300a66e9c587f56b052d255a5b628abd6edfce54))
* **web:** move the ticket's Analysis/Audit switch onto the shared tab strip ([45e716d](https://github.com/t11z/vesta/commit/45e716d34ab2c8051c4351fb987f7c612e06f935))
* **web:** rebuild Inbox, Log and Profile on Deep Field and frame Admin ([14e2a8b](https://github.com/t11z/vesta/commit/14e2a8be1d91e430e63aa5adfd8cfd34aa18fafc))
* **web:** rebuild Inbox, Log and Profile on Deep Field and frame Admin ([f17b098](https://github.com/t11z/vesta/commit/f17b098cb254a23c2074856cbb1ee3d334304b31))
* **web:** rebuild the ticket page and bring modals and admin sections onto Deep Field ([a679dd1](https://github.com/t11z/vesta/commit/a679dd1aa643ba94426c1d489d674dc39523507a))
* **web:** rebuild the ticket page on Deep Field ([e96d826](https://github.com/t11z/vesta/commit/e96d826c18cc64bba4770c5fedad213c7bb2747c))
* **web:** Rules, one place for the standing decisions vesta applies ([db96f58](https://github.com/t11z/vesta/commit/db96f588ae0e865aec43343b5833d81e9822c82a))
* **web:** Rules, one place for the standing decisions vesta applies ([254af61](https://github.com/t11z/vesta/commit/254af615f215685770d8280f40e303912755ab04))


### Bug Fixes

* **web:** keep a scrolled tab strip from widening the page ([b1d63bc](https://github.com/t11z/vesta/commit/b1d63bc57cb9083bdc2275de9ffdb783227a58b3))

## [2.9.0](https://github.com/t11z/vesta/compare/v2.8.0...v2.9.0) (2026-12-08)


### Features

* add pqc-check gate, hybrid Ed25519 + ML-DSA-65 agent auth and post-quantum TLS ([#383](https://github.com/t11z/vesta/issues/383)) ([b1f2503](https://github.com/t11z/vesta/commit/b1f2503dc7233b2d8e090e7920b7620b4f80cc63))
* move hosts installed before the rename to the vesta layout ([#399](https://github.com/t11z/vesta/issues/399)) ([dc931f8](https://github.com/t11z/vesta/commit/dc931f8e9903f1cfc68ee4e0bd499f9fddc5428f))
* name the product vesta in docs, dashboard, Discord and prompts ([#389](https://github.com/t11z/vesta/issues/389)) ([5bcd431](https://github.com/t11z/vesta/commit/5bcd431785af2a066f9b59a340e23baf09e8d7a1))
* name the server's data and runtime identifiers vesta ([#398](https://github.com/t11z/vesta/issues/398)) ([658008c](https://github.com/t11z/vesta/commit/658008c05499092367f284fe857d1eb0f3861c8f))
* **release:** publish as vesta-server and vesta-agent with a dual-name transition ([#388](https://github.com/t11z/vesta/issues/388)) ([5ec1715](https://github.com/t11z/vesta/commit/5ec1715dc6cb87d74acc660eb2e396a125dc4acf))
* rename every configuration variable to VESTA_* with a KENNY_* fallback ([#391](https://github.com/t11z/vesta/issues/391)) ([905b6fa](https://github.com/t11z/vesta/commit/905b6fa336f6f84ea6a4bfa6d038bbe951bf53b3))
* **web:** put the dashboard on the Deep Field design system ([34642ef](https://github.com/t11z/vesta/commit/34642efaafb6724309b2d87853f9e94bc7c3c58b))
* **web:** put the open findings first on the host page ([cb66bee](https://github.com/t11z/vesta/commit/cb66bee7768ba3b400e1879599633ea8bb505664))
* **web:** rebuild the dashboard on Deep Field ([bb73b47](https://github.com/t11z/vesta/commit/bb73b47206c3c055ab582591efb66caac18d96d5))
* **web:** rebuild the shell on Deep Field's shell classes ([237357d](https://github.com/t11z/vesta/commit/237357d2daa94a1e05394dba4798360f8ef1af63))
* **web:** rebuild Today and Fleet around the admin's questions ([6f24609](https://github.com/t11z/vesta/commit/6f246096c50d6be7fc028882d98e2d816c34a73f))
