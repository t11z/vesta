# Changelog

## [3.0.0](https://github.com/t11z/vesta/compare/v2.10.0...v3.0.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* the Discord bot, Discord account linking and the Discord alert webhook are gone. VESTA_DISCORD_* settings are ignored, except VESTA_DISCORD_MAX_TURNS_PER_TICKET, which is read as its new name VESTA_TICKET_MAX_TURNS (a stored override moves on startup).

### Features

* give the tray and /favicon.ico the vesta pulsar icon ([c381938](https://github.com/t11z/vesta/commit/c381938de9818d7d5647d5365f4b7a4311e1b7ab))
* remove the Discord surface ([#428](https://github.com/t11z/vesta/issues/428)) ([75a945e](https://github.com/t11z/vesta/commit/75a945e4c2b0d79ebe04399153f61e548a52b5a0))
* **tickets:** chat with vesta inside the ticket, decide gates inline ([ba846f4](https://github.com/t11z/vesta/commit/ba846f41cea963c45151527b775fb02803f57dd0))
* **tickets:** chat with vesta inside the ticket, decide gates inline ([2b89d86](https://github.com/t11z/vesta/commit/2b89d869d7042546857aebab810b65a9623023d5))
* use the account's Gravatar instead of a picked avatar ([9d96d15](https://github.com/t11z/vesta/commit/9d96d15c68883eba75cadcfdd58380f5c8096dc8))
* **web:** finish the move to Deep Field and give the console its motion ([7e0fbc3](https://github.com/t11z/vesta/commit/7e0fbc3baeb84e60290d6e5976b0c55e5eaee7b3))
* **web:** give Modal an exit, a standard head and foot, and its own layer ([e06040b](https://github.com/t11z/vesta/commit/e06040b70b2460d7b0565d2b73b6ac5a3eff771c))
* **web:** give stewards their own page with send dialog and waiting recommendations ([#429](https://github.com/t11z/vesta/issues/429)) ([c0fa4b2](https://github.com/t11z/vesta/commit/c0fa4b2a6c207d0e1c21a8147b318282a0721bfd))
* **web:** open a machine straight from its fleet card or row ([9325157](https://github.com/t11z/vesta/commit/932515772fa278a4a7375c9bef00a1dbb888ea66))
* **web:** slide Ask vesta in from the right and switch the theme in one step ([001202d](https://github.com/t11z/vesta/commit/001202d0b381a3e5775ce29f560d238ecc4027ef))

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
