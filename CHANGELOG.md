# Changelog

## [0.18.2](https://github.com/AksharP5/cohall/compare/v0.18.1...v0.18.2) (2027-01-02)


### Bug Fixes

* **cli:** validate send and delegate arguments locally before network target checks ([#971](https://github.com/AksharP5/cohall/issues/971)) ([8a45442](https://github.com/AksharP5/cohall/commit/8a454425ecfeb8d4c1762494e9ef1209ba046b70))
* **device:** rotate worker log at runtime and guard stderr journal check ([#968](https://github.com/AksharP5/cohall/issues/968)) ([edbdfc4](https://github.com/AksharP5/cohall/commit/edbdfc44be19850a97f3e650b3ff72b559f14e71))
* **device:** sync private files before rename and handle short config writes ([#967](https://github.com/AksharP5/cohall/issues/967)) ([d7a32b4](https://github.com/AksharP5/cohall/commit/d7a32b4538d872a8e90c3cba1239e105d798d1a0))
* **mcp:** close server cleanly on abrupt stdin close or error and unref wait heartbeat ([#964](https://github.com/AksharP5/cohall/issues/964)) ([a1984ce](https://github.com/AksharP5/cohall/commit/a1984ce5da9bd68f4a4fdef4798d6f339de88b1c))
* **providers:** preserve diagnostics and session recovery when large prompts hit EPIPE ([#965](https://github.com/AksharP5/cohall/issues/965)) ([f7d6092](https://github.com/AksharP5/cohall/commit/f7d6092754df36f9dbb39193f68d89ebb9423407))
* **relay:** keep restricted sessions without TaskAccepted and stop retrying stale turns ([#960](https://github.com/AksharP5/cohall/issues/960)) ([c496aae](https://github.com/AksharP5/cohall/commit/c496aae88a08bf26617c91be2f83cdc3a12d1833))
* **relay:** persist botsUnavailable updates even when bots list is omitted ([#972](https://github.com/AksharP5/cohall/issues/972)) ([604abbc](https://github.com/AksharP5/cohall/commit/604abbc044470645b6de7f816dca49eb55269b93))
* **relay:** release slow-closing socket caps and harden HTTP error responses ([#961](https://github.com/AksharP5/cohall/issues/961)) ([2400573](https://github.com/AksharP5/cohall/commit/2400573b163e9b5a0450a645a636aac77c836ef2))
* **windows:** resolve fnm_multishells paths for both entrypoint and node executable ([#973](https://github.com/AksharP5/cohall/issues/973)) ([36d05a0](https://github.com/AksharP5/cohall/commit/36d05a0015b4c5c94a0a794d64aba1432e24f257))
* **windows:** stop the worker's PowerShell respawn loop on restart ([#956](https://github.com/AksharP5/cohall/issues/956)) ([1fd1f44](https://github.com/AksharP5/cohall/commit/1fd1f449b5ed2a6fac3ab221ab8f79888034fae3))


### Performance Improvements

* **client:** cache confirmed relay health capabilities and normalize header lookups ([#969](https://github.com/AksharP5/cohall/issues/969)) ([1862ce6](https://github.com/AksharP5/cohall/commit/1862ce6127c8bf4e793c9fa6a49e1978abc4079e))
* **device:** cut Grok Bot idle polling by 20x, shrink bounded reads, and cache private groups ([#970](https://github.com/AksharP5/cohall/issues/970)) ([911ef2f](https://github.com/AksharP5/cohall/commit/911ef2fa5833112965744c7481a3ba1d7a67dbfc))
* **doctor:** cut cohall doctor latency in half and surface MCP startup stderr ([#963](https://github.com/AksharP5/cohall/issues/963)) ([8f98afe](https://github.com/AksharP5/cohall/commit/8f98afe1552404f1ff4fc8b661835e5f40dbea3b))
* **relay:** cut fleet upgrade dispatch time by 65x with batched claims ([#958](https://github.com/AksharP5/cohall/issues/958)) ([fb57e9f](https://github.com/AksharP5/cohall/commit/fb57e9fc767897aa676b4813e8d6a2ec383cda34))
* **relay:** eliminate O(N) history pruning and full scans on sessions and offline tools ([#959](https://github.com/AksharP5/cohall/issues/959)) ([157d273](https://github.com/AksharP5/cohall/commit/157d273ee44d11e000e682a2d36f5b493938ab21))
* **relay:** export startRelayServer to run live property and permission tests in-process ([#974](https://github.com/AksharP5/cohall/issues/974)) ([c3f9b22](https://github.com/AksharP5/cohall/commit/c3f9b22fe9d78d801df7baa0e85fcef5860cd84b))

## [0.18.1](https://github.com/AksharP5/cohall/compare/v0.18.0...v0.18.1) (2027-01-02)


### Bug Fixes

* **claude:** say how to allow actions the worker refused ([#952](https://github.com/AksharP5/cohall/issues/952)) ([297c664](https://github.com/AksharP5/cohall/commit/297c6644de9ce7748bd2579add3fe35afb0e12d5))
* **claude:** start a new session when a warning comes before the missing-session error ([#954](https://github.com/AksharP5/cohall/issues/954)) ([54a8c65](https://github.com/AksharP5/cohall/commit/54a8c655357429d684de6cabb12307a7bc3dada4))
* **doctor:** show when the worker was last connected and who owns the gateway file ([#953](https://github.com/AksharP5/cohall/issues/953)) ([da3646a](https://github.com/AksharP5/cohall/commit/da3646a7acd5ac6bb8604cd13f7220ece8f1ac8a))
* **inbox:** show work that just finished first ([#950](https://github.com/AksharP5/cohall/issues/950)) ([fd33b2d](https://github.com/AksharP5/cohall/commit/fd33b2d3ce59c158f98f6dd699ebef7f3392bfda))

## [0.18.0](https://github.com/AksharP5/cohall/compare/v0.17.30...v0.18.0) (2027-01-01)


### Features

* **device:** keep a dated worker log where the system doesn't ([#939](https://github.com/AksharP5/cohall/issues/939)) ([a6e7972](https://github.com/AksharP5/cohall/commit/a6e79722fd51411673cd02a34ae4161661e4771b))


### Bug Fixes

* **cli:** stop a target without @ from running on another computer ([#941](https://github.com/AksharP5/cohall/issues/941)) ([e40d4c1](https://github.com/AksharP5/cohall/commit/e40d4c1a23b86eac6da9ae8aac1ea03a7afadf66))
* **device:** connect workers to the relay through a proxy ([#943](https://github.com/AksharP5/cohall/issues/943)) ([3b2b004](https://github.com/AksharP5/cohall/commit/3b2b004fc9b9786c2ccc8537fbedf971c3ece6b9))
* **join:** check the relay address before sending the pairing token ([#942](https://github.com/AksharP5/cohall/issues/942)) ([8901e36](https://github.com/AksharP5/cohall/commit/8901e36a83da167bf5f1a58bda4c0205c43ea3e0))
* **join:** reserve disk space before using the one-use pairing token ([#944](https://github.com/AksharP5/cohall/issues/944)) ([58983b7](https://github.com/AksharP5/cohall/commit/58983b7b978b29c34ba58f6fa82335707dbe36ed))
* **service:** explain why the worker service cannot be installed ([#945](https://github.com/AksharP5/cohall/issues/945)) ([f254306](https://github.com/AksharP5/cohall/commit/f2543068ba89f2558286d7e5c46c6802f54cfa95))
* **upgrade:** say which account can upgrade Cohall ([#946](https://github.com/AksharP5/cohall/issues/946)) ([e452f1c](https://github.com/AksharP5/cohall/commit/e452f1cfdbead7db1f98434a681cade47b299195))
* **windows:** run the worker without a window ([#948](https://github.com/AksharP5/cohall/issues/948)) ([47830c8](https://github.com/AksharP5/cohall/commit/47830c8b6ac614aa440847abdb620dd1770c4829))
* **windows:** stop a busy worker's agents when it restarts ([#947](https://github.com/AksharP5/cohall/issues/947)) ([ed033fb](https://github.com/AksharP5/cohall/commit/ed033fbfe6b4202222515b70bec48354c2e17da4))

## [0.17.30](https://github.com/AksharP5/cohall/compare/v0.17.29...v0.17.30) (2027-01-01)


### Bug Fixes

* **bots:** ask the bot again after a relay backup is restored ([#935](https://github.com/AksharP5/cohall/issues/935)) ([8b61c0e](https://github.com/AksharP5/cohall/commit/8b61c0e0b2bf84f9de195ec7b47e575747b325b1))
* **bots:** keep every bot available when one has a bad name ([#934](https://github.com/AksharP5/cohall/issues/934)) ([62358e7](https://github.com/AksharP5/cohall/commit/62358e709029fdcf028098dd3eca7d18dc236729))
* **bots:** remove undelivered bot answers from disk after a week ([#938](https://github.com/AksharP5/cohall/issues/938)) ([fc93880](https://github.com/AksharP5/cohall/commit/fc938802f12487abc39c2294b2e226f0081c3874))
* **bots:** send a prompt again when the gateway never received it ([#933](https://github.com/AksharP5/cohall/issues/933)) ([842ea5b](https://github.com/AksharP5/cohall/commit/842ea5ba1e4078af045eea809495f59806f088e6))
* **claude:** say so when Claude Code finishes without a reply ([#932](https://github.com/AksharP5/cohall/issues/932)) ([3e5bd1d](https://github.com/AksharP5/cohall/commit/3e5bd1d8717e70c845afaf4923ec235e02172ffa))
* **cli:** keep device lists and downloads working through a relay restart ([#926](https://github.com/AksharP5/cohall/issues/926)) ([60b3fb5](https://github.com/AksharP5/cohall/commit/60b3fb5817de33ad8fec4f2138e59f2e14d17b71))
* **cli:** let delegate take the target as its first word like send does ([a383dfc](https://github.com/AksharP5/cohall/commit/a383dfc1c85e8853058520143eb4d207dba342d0))
* **codex:** start a new session when a warning comes before the missing-session error ([#931](https://github.com/AksharP5/cohall/issues/931)) ([f1feff4](https://github.com/AksharP5/cohall/commit/f1feff4f07bb3a608d0910eb85cd33b759cd3942))
* **device:** stop the agent when the worker's terminal closes ([#928](https://github.com/AksharP5/cohall/issues/928)) ([1ca2b06](https://github.com/AksharP5/cohall/commit/1ca2b06f4018cf951b9f09689307ee737e430c7a))
* **relay:** allow backups beneath folders only you can write to ([#930](https://github.com/AksharP5/cohall/issues/930)) ([a456090](https://github.com/AksharP5/cohall/commit/a456090293c33379209e48e03d156fc38f361673))
* **relay:** keep credentials valid after the relay clock runs behind ([#937](https://github.com/AksharP5/cohall/issues/937)) ([2286210](https://github.com/AksharP5/cohall/commit/22862102ce3bf7f0d5f3bb19543a50f2afedb4ef))
* **relay:** let restricted agents delegate while their worker reconnects ([#936](https://github.com/AksharP5/cohall/issues/936)) ([34f5d82](https://github.com/AksharP5/cohall/commit/34f5d8202a6a87ce097f25bfcd7fa5549689d8d3))

## [0.17.29](https://github.com/AksharP5/cohall/compare/v0.17.28...v0.17.29) (2027-01-01)


### Bug Fixes

* **claude:** say where to sign in when Claude Code is signed out ([#923](https://github.com/AksharP5/cohall/issues/923)) ([c50a20e](https://github.com/AksharP5/cohall/commit/c50a20ecaf7b18a0026f0d8888c8d0cedaf8c672))
* **opencode:** finish the task when one action is refused ([#925](https://github.com/AksharP5/cohall/issues/925)) ([106cf06](https://github.com/AksharP5/cohall/commit/106cf067c493ade397e828d9d0e5f962775ac741))
* **opencode:** report a usage limit instead of waiting for it to reset ([#922](https://github.com/AksharP5/cohall/issues/922)) ([b898b3e](https://github.com/AksharP5/cohall/commit/b898b3ed11882bf91bff42976278a5e924c0ba95))

## [0.17.28](https://github.com/AksharP5/cohall/compare/v0.17.27...v0.17.28) (2027-01-01)


### Bug Fixes

* **client:** reject another thread’s reply before routing or clearing results ([#917](https://github.com/AksharP5/cohall/issues/917)) ([37de56a](https://github.com/AksharP5/cohall/commit/37de56aeeeb65436fb0c48410be8cb09e6a5e84a))
* **relay:** stop waiting as soon as the requester loses access ([#920](https://github.com/AksharP5/cohall/issues/920)) ([e3b30c6](https://github.com/AksharP5/cohall/commit/e3b30c69bc9818ee82accaef26e437e3bc460231))


### Performance Improvements

* **relay:** share each trace update across waiting clients ([#919](https://github.com/AksharP5/cohall/issues/919)) ([eed6905](https://github.com/AksharP5/cohall/commit/eed69057bd3d98e6fa3bae040138770f264655a5))

## [0.17.27](https://github.com/AksharP5/cohall/compare/v0.17.26...v0.17.27) (2026-12-31)


### Bug Fixes

* **client:** reject another task’s result or inbox receipt ([#913](https://github.com/AksharP5/cohall/issues/913)) ([96ba0fd](https://github.com/AksharP5/cohall/commit/96ba0fd98f6f691900082bdc6b2c39c997302cc6))
* **cli:** warn when a pending inbox receipt returns 404 ([#911](https://github.com/AksharP5/cohall/issues/911)) ([880fdb0](https://github.com/AksharP5/cohall/commit/880fdb0bf7d32d7f0501df10c9261a495ed512e9))


### Performance Improvements

* **relay:** resolve named bots without scanning every roster ([#907](https://github.com/AksharP5/cohall/issues/907)) ([c1094c5](https://github.com/AksharP5/cohall/commit/c1094c5740504adc368a753d1cc41620fd28a4ed))
* **relay:** share device pages across simultaneous watch refreshes ([#914](https://github.com/AksharP5/cohall/issues/914)) ([d18e670](https://github.com/AksharP5/cohall/commit/d18e670f0a008c7cffd04554db964dc5d1c055da))
* **relay:** share large results among clients waiting on the same task ([#910](https://github.com/AksharP5/cohall/issues/910)) ([a302124](https://github.com/AksharP5/cohall/commit/a3021244c8778b9e957a75ff1fe0601a730ad515))

## [0.17.26](https://github.com/AksharP5/cohall/compare/v0.17.25...v0.17.26) (2026-12-31)


### Bug Fixes

* **cli:** keep accepted task IDs recoverable when stdout fails ([#906](https://github.com/AksharP5/cohall/issues/906)) ([016e99f](https://github.com/AksharP5/cohall/commit/016e99f9f606a22c12f858e8d60e537e462bce03))
* **cli:** let skill installs retry after running out of disk space ([#903](https://github.com/AksharP5/cohall/issues/903)) ([3badba4](https://github.com/AksharP5/cohall/commit/3badba4895a5bc34245b29b9a11217d8fb79dd8d))
* **relay:** stop overdue tasks when workers lose file support ([#899](https://github.com/AksharP5/cohall/issues/899)) ([7a67fa9](https://github.com/AksharP5/cohall/commit/7a67fa9a5245bd4ffbbb7fb53434f5299f556aaa))


### Performance Improvements

* **bots:** cut round trips for bot lists and named sends ([#896](https://github.com/AksharP5/cohall/issues/896)) ([34d5cbc](https://github.com/AksharP5/cohall/commit/34d5cbcae0ba338b363e2269480421232e28806d))
* **relay:** resolve Unicode worker names without paging the whole fleet ([#902](https://github.com/AksharP5/cohall/issues/902)) ([0a92fa0](https://github.com/AksharP5/cohall/commit/0a92fa0df1069f0fe4edac25ed33f5948cbe07fc))
* **relay:** skip unrelated workers when listing and routing bots ([#901](https://github.com/AksharP5/cohall/issues/901)) ([f3ae9d3](https://github.com/AksharP5/cohall/commit/f3ae9d3def294624c81e3b625384fc9bf232195f))
* **relay:** stop repeating cancellations as other tasks finish ([#898](https://github.com/AksharP5/cohall/issues/898)) ([abc6c2a](https://github.com/AksharP5/cohall/commit/abc6c2a5c4a8bac31945d4e8a65529f0e17859f7))

## [0.17.25](https://github.com/AksharP5/cohall/compare/v0.17.24...v0.17.25) (2026-12-31)


### Bug Fixes

* **cli:** leave results in the inbox when writing them fails ([#893](https://github.com/AksharP5/cohall/issues/893)) ([2acb77d](https://github.com/AksharP5/cohall/commit/2acb77d2c8413f0a76003cf3a17f27a2cf0e1d11))

## [0.17.24](https://github.com/AksharP5/cohall/compare/v0.17.23...v0.17.24) (2026-12-31)


### Bug Fixes

* **providers:** return finished answers when helpers keep stderr open ([#891](https://github.com/AksharP5/cohall/issues/891)) ([cf8d248](https://github.com/AksharP5/cohall/commit/cf8d2480fe0c6906811b9737040d4aa73dd567a8))


### Performance Improvements

* **mcp:** reuse compiled modules across agent sessions ([#890](https://github.com/AksharP5/cohall/issues/890)) ([4b1c887](https://github.com/AksharP5/cohall/commit/4b1c887d8478fbf6cad589c5bc546652a8828206))
* **relay:** skip repeated sorting when tasks share a deadline ([#888](https://github.com/AksharP5/cohall/issues/888)) ([0f2ee75](https://github.com/AksharP5/cohall/commit/0f2ee75cc785785909bd11469d065643097ee420))

## [0.17.23](https://github.com/AksharP5/cohall/compare/v0.17.22...v0.17.23) (2026-12-31)


### Bug Fixes

* **cli:** pause trace polling when a pipe stops reading ([#883](https://github.com/AksharP5/cohall/issues/883)) ([fdd05b5](https://github.com/AksharP5/cohall/commit/fdd05b5df94673bc06e2e440d86c75a59de68cbd))
* **relay:** keep late descendants from restarting cancelled work ([#886](https://github.com/AksharP5/cohall/issues/886)) ([141aac2](https://github.com/AksharP5/cohall/commit/141aac2d0f911bcf5255dc52fdfb1ed695c06b5a))


### Performance Improvements

* **mcp:** send thread result previews from the relay ([#880](https://github.com/AksharP5/cohall/issues/880)) ([d77de70](https://github.com/AksharP5/cohall/commit/d77de70d1df511bc3d715a8979e387d128cd4233))
* **relay:** avoid loading every child prompt during cancellation ([#885](https://github.com/AksharP5/cohall/issues/885)) ([d6a24f5](https://github.com/AksharP5/cohall/commit/d6a24f528cbdb8f58e5b87bf816865ce064640e7))
* **trace:** cut repeat transfers for workspace and question history ([#884](https://github.com/AksharP5/cohall/issues/884)) ([da37621](https://github.com/AksharP5/cohall/commit/da37621b568e63be6b215ef201e6f24cd3516fb5))

## [0.17.22](https://github.com/AksharP5/cohall/compare/v0.17.21...v0.17.22) (2026-12-31)


### Bug Fixes

* **build:** keep the CLI usable while rebuilding the package ([#876](https://github.com/AksharP5/cohall/issues/876)) ([7475f58](https://github.com/AksharP5/cohall/commit/7475f588398c347526b89afadd546e387f317b39))
* **claude:** explain when tool records push output past 32 MiB ([#873](https://github.com/AksharP5/cohall/issues/873)) ([75daf6f](https://github.com/AksharP5/cohall/commit/75daf6fb9051ebe660e50db247e69eafdd981f0e))
* **tasks:** resume a replacement session after its first turn fails ([#871](https://github.com/AksharP5/cohall/issues/871)) ([e922b12](https://github.com/AksharP5/cohall/commit/e922b12014bfe7bf13c31d81ae4408ed7ec112c6))
* **upgrade:** keep retrying an announced release while its archive propagates ([#879](https://github.com/AksharP5/cohall/issues/879)) ([2c0972b](https://github.com/AksharP5/cohall/commit/2c0972be4a8af265f58605b89dfd3269140f24ea))


### Performance Improvements

* **claude:** read large tool records once per turn ([#874](https://github.com/AksharP5/cohall/issues/874)) ([ab72d07](https://github.com/AksharP5/cohall/commit/ab72d0728433578187551f849ac90d77fe7f82b4))
* **relay:** list active sessions without sorting the entire history ([#875](https://github.com/AksharP5/cohall/issues/875)) ([8835fa8](https://github.com/AksharP5/cohall/commit/8835fa8aa014d9311a7f1c4bc88815a0afb2b6d4))
* **relay:** revoke a forgotten worker’s sessions without scanning unrelated clients ([#877](https://github.com/AksharP5/cohall/issues/877)) ([4b9dc87](https://github.com/AksharP5/cohall/commit/4b9dc87f0a231817691adafe35131646223920d1))

## [0.17.21](https://github.com/AksharP5/cohall/compare/v0.17.20...v0.17.21) (2026-12-31)


### Bug Fixes

* **opencode:** stop reporting cut-off answers as complete ([#865](https://github.com/AksharP5/cohall/issues/865)) ([af03eae](https://github.com/AksharP5/cohall/commit/af03eae43107f705eef9bcf663ec48c8180cc2f5))
* **providers:** keep the reason at the end of long task errors ([#867](https://github.com/AksharP5/cohall/issues/867)) ([b826358](https://github.com/AksharP5/cohall/commit/b8263583af3bcaaf4e36d606a49ab915bdb622fa))
* **upgrade:** retry missing downloads even after pages of package manager warnings ([#869](https://github.com/AksharP5/cohall/issues/869)) ([8de6061](https://github.com/AksharP5/cohall/commit/8de60619ac193a15d516d4b7a9532d4aa37bc0b1))


### Performance Improvements

* **relay:** clear expired history without pausing a second between batches ([#863](https://github.com/AksharP5/cohall/issues/863)) ([ff08a22](https://github.com/AksharP5/cohall/commit/ff08a22715d24c26f2ba6ebace7848970254a046))
* **relay:** find workers with Xcode or a browser without decoding the fleet ([#870](https://github.com/AksharP5/cohall/issues/870)) ([0e2834f](https://github.com/AksharP5/cohall/commit/0e2834faf325d030c36ad3e8fff377e8740a37cb))

## [0.17.20](https://github.com/AksharP5/cohall/compare/v0.17.19...v0.17.20) (2026-12-31)


### Bug Fixes

* **relay:** process overdue tasks without pausing a second every 100 tasks ([#861](https://github.com/AksharP5/cohall/issues/861)) ([3bd7cdb](https://github.com/AksharP5/cohall/commit/3bd7cdb0dcaeadf6dc4e3e2824b1002053e5cd38))
* **relay:** resolve a bot before checking its deadline support ([#855](https://github.com/AksharP5/cohall/issues/855)) ([371424a](https://github.com/AksharP5/cohall/commit/371424a32b48d31c2c822c85a3b74ab832de73e1))
* **worker:** keep complete characters in long bot descriptions ([#856](https://github.com/AksharP5/cohall/issues/856)) ([de62c2d](https://github.com/AksharP5/cohall/commit/de62c2d08a3a2444a25c59e73808f474a03514b5))


### Performance Improvements

* **cli:** list 4,096 workers in one request instead of 16 ([#853](https://github.com/AksharP5/cohall/issues/853)) ([fd24b79](https://github.com/AksharP5/cohall/commit/fd24b79fa4c445b43cf2cd2c16cc06c7545ddca5))
* **relay:** find workers by workspace without scanning every queue ([#860](https://github.com/AksharP5/cohall/issues/860)) ([47542d5](https://github.com/AksharP5/cohall/commit/47542d5e003411ee2961316d35438eda52ef7b7b))
* **relay:** keep task status responsive during large watch and usage reports ([#857](https://github.com/AksharP5/cohall/issues/857)) ([526d8f2](https://github.com/AksharP5/cohall/commit/526d8f2cffb52d39572d552c225cf7b05edb4788))
* **relay:** recover interrupted tasks without probing every worker ([#858](https://github.com/AksharP5/cohall/issues/858)) ([05ea931](https://github.com/AksharP5/cohall/commit/05ea931d485262b1439ef85885f95cf533cc87ba))

## [0.17.19](https://github.com/AksharP5/cohall/compare/v0.17.18...v0.17.19) (2026-12-31)


### Bug Fixes

* **device:** keep workers connected when the bot list exceeds 1 MiB ([#849](https://github.com/AksharP5/cohall/issues/849)) ([ba7c0b5](https://github.com/AksharP5/cohall/commit/ba7c0b55a22fa757a01b86fbd718ad3543ec0cf3))
* **relay:** show complete task IDs when work blocks device removal ([#843](https://github.com/AksharP5/cohall/issues/843)) ([c905c79](https://github.com/AksharP5/cohall/commit/c905c7972247b8f8e68f03b67b0c55d317846e39))


### Performance Improvements

* **relay:** count scoped usage in device order without sorting every page ([#851](https://github.com/AksharP5/cohall/issues/851)) ([73b4b97](https://github.com/AksharP5/cohall/commit/73b4b9777e365eb50f49ebbc690dcd80d3bff681))
* **relay:** keep device watches current across progress and inbox updates ([#846](https://github.com/AksharP5/cohall/issues/846)) ([abdc21c](https://github.com/AksharP5/cohall/commit/abdc21c01aa7fb058d6704729d0b449ef5771c1a))
* **relay:** skip unrelated workers when routing a bot by ID ([#850](https://github.com/AksharP5/cohall/issues/850)) ([decf886](https://github.com/AksharP5/cohall/commit/decf8867a596f498b6b6968ae4bfe733ab8b54cb))

## [0.17.18](https://github.com/AksharP5/cohall/compare/v0.17.17...v0.17.18) (2026-12-31)


### Bug Fixes

* **device:** deliver the output file that fits alongside the answer ([#842](https://github.com/AksharP5/cohall/issues/842)) ([4e8cf31](https://github.com/AksharP5/cohall/commit/4e8cf31f830d3d3bcecbae930d6ea2a3dbf2404a))
* **upgrades:** keep long installer errors from hiding pending work ([#833](https://github.com/AksharP5/cohall/issues/833)) ([cf2ba8e](https://github.com/AksharP5/cohall/commit/cf2ba8ee26d9363aa268b2850dbb39c24957714d))


### Performance Improvements

* **relay:** look up named workers without scanning the whole fleet ([#835](https://github.com/AksharP5/cohall/issues/835)) ([032159e](https://github.com/AksharP5/cohall/commit/032159edf7b61cbd58888497f453c2326ebb4dbe))
* **relay:** skip acknowledged history when clearing the inbox ([#837](https://github.com/AksharP5/cohall/issues/837)) ([995dc81](https://github.com/AksharP5/cohall/commit/995dc81323a0858cc31990ff62b433aa196c0b2f))
* **relay:** skip offline workers when checking for a live match ([#839](https://github.com/AksharP5/cohall/issues/839)) ([ec4d340](https://github.com/AksharP5/cohall/commit/ec4d3407f89b1fcb8007275ddb07719a06f881be))
* **relay:** skip unrelated providers before checking worker queues ([#840](https://github.com/AksharP5/cohall/issues/840)) ([194a9fb](https://github.com/AksharP5/cohall/commit/194a9fba838348d07f285c4bf2308892106fa691))

## [0.17.17](https://github.com/AksharP5/cohall/compare/v0.17.16...v0.17.17) (2026-12-31)


### Bug Fixes

* **cli:** keep device watch errors visible in short terminals ([#828](https://github.com/AksharP5/cohall/issues/828)) ([d11106d](https://github.com/AksharP5/cohall/commit/d11106d5b7b0574ac37a1b031d33136a40310a10))
* **usage:** report retained work across large fleets without hitting the response limit ([#829](https://github.com/AksharP5/cohall/issues/829)) ([d12cf33](https://github.com/AksharP5/cohall/commit/d12cf33eb1d7010aa04650d96d1f4edf93c48530))


### Performance Improvements

* **relay:** skip unchanged device scans for restricted watches ([#825](https://github.com/AksharP5/cohall/issues/825)) ([fe3ef18](https://github.com/AksharP5/cohall/commit/fe3ef1846875d9eda4b234d1d287cb3140aa1575))
* **watch:** refresh unchanged multi-page device lists in one request ([#827](https://github.com/AksharP5/cohall/issues/827)) ([ddbde3a](https://github.com/AksharP5/cohall/commit/ddbde3a04886d0af527c719667b45d4f818224f6))

## [0.17.16](https://github.com/AksharP5/cohall/compare/v0.17.15...v0.17.16) (2026-12-31)


### Bug Fixes

* **bots:** discard pending replies after cancellation ([#816](https://github.com/AksharP5/cohall/issues/816)) ([7ccbd55](https://github.com/AksharP5/cohall/commit/7ccbd5501841300cdd68dae4f24785a1e5dcd3cc))
* **client:** list large sets of restricted pairings in cohall sessions ([#823](https://github.com/AksharP5/cohall/issues/823)) ([6fbd310](https://github.com/AksharP5/cohall/commit/6fbd3108b72d408a7d838b7787de09f6f20d1c88))
* **client:** preserve lost task warnings through proxy errors ([#822](https://github.com/AksharP5/cohall/issues/822)) ([0dcb807](https://github.com/AksharP5/cohall/commit/0dcb807dc27c22f16d9cd8b2f9100eec62a2cc7e))
* **client:** warn before resending a task after an uncertain submission ([#818](https://github.com/AksharP5/cohall/issues/818)) ([396c7f9](https://github.com/AksharP5/cohall/commit/396c7f9666b22dacfceac5aafb4295b7bbba1ee5))
* **relay:** return the saved task ID when assignment must retry ([#819](https://github.com/AksharP5/cohall/issues/819)) ([432fcc9](https://github.com/AksharP5/cohall/commit/432fcc92bf023ef7de29480303e89967429bd7b5))


### Performance Improvements

* **relay:** skip child tasks and unrelated bot turns on thread follow-ups ([#821](https://github.com/AksharP5/cohall/issues/821)) ([2c6a97f](https://github.com/AksharP5/cohall/commit/2c6a97fb167fba24da9d747e52e7438c4a9ef1bc))

## [0.17.15](https://github.com/AksharP5/cohall/compare/v0.17.14...v0.17.15) (2026-12-31)


### Bug Fixes

* **device:** finish bot startup writes before confirming cancellation ([#811](https://github.com/AksharP5/cohall/issues/811)) ([f7d839e](https://github.com/AksharP5/cohall/commit/f7d839e782b37a5422546e671d8a8b4576f9792d))
* **device:** stop counting finished turns as crashes after a restore ([#812](https://github.com/AksharP5/cohall/issues/812)) ([9eb5528](https://github.com/AksharP5/cohall/commit/9eb55287ca4c05a4338907a9c343609cf3e723a6))


### Performance Improvements

* **cli:** speed up repeated commands with Node’s compile cache ([#813](https://github.com/AksharP5/cohall/issues/813)) ([86f6516](https://github.com/AksharP5/cohall/commit/86f6516ac93d0fb958a3655b78b0aaed480b8c68))
* **relay:** cut transfer size for large results and conversations ([#814](https://github.com/AksharP5/cohall/issues/814)) ([383f3c6](https://github.com/AksharP5/cohall/commit/383f3c6c54cdfd292235e65ba8b2d0378134ee85))
* **relay:** skip unrelated messages after the first page of tasks ([#809](https://github.com/AksharP5/cohall/issues/809)) ([430418e](https://github.com/AksharP5/cohall/commit/430418e38e7d8be2fa3c57948c69236c1909b09d))
* **relay:** skip unrelated turns when resuming client sessions ([#807](https://github.com/AksharP5/cohall/issues/807)) ([6b33027](https://github.com/AksharP5/cohall/commit/6b330272487cf739f258e24aca1c17d98d9a20e5))

## [0.17.14](https://github.com/AksharP5/cohall/compare/v0.17.13...v0.17.14) (2026-12-31)


### Bug Fixes

* **bots:** discard replies that arrive after worker cleanup ([#801](https://github.com/AksharP5/cohall/issues/801)) ([d15e6cb](https://github.com/AksharP5/cohall/commit/d15e6cb60be3954072a6d4ea016359519ef759ef))
* **bots:** recognize the latest reply after a relay restore ([#800](https://github.com/AksharP5/cohall/issues/800)) ([1ba6a22](https://github.com/AksharP5/cohall/commit/1ba6a2244f0a62d74d28da7d92c00c313ae87ca8))
* **cli:** cancel stale relay warnings after a successful retry ([#806](https://github.com/AksharP5/cohall/issues/806)) ([beca768](https://github.com/AksharP5/cohall/commit/beca768bed9483007634b48a761c415a8e0356b5))


### Performance Improvements

* **cli:** skip bot and setup imports on everyday commands ([#799](https://github.com/AksharP5/cohall/issues/799)) ([ee3a465](https://github.com/AksharP5/cohall/commit/ee3a4650fc15f6f08a3a26c587d417bc76d745d7))
* **relay:** refresh each thread once when trimming history ([#802](https://github.com/AksharP5/cohall/issues/802)) ([8318a9c](https://github.com/AksharP5/cohall/commit/8318a9c5b1c545f5e0bece468f7cc80bc392b037))
* **relay:** skip unrelated messages on long shared threads ([#797](https://github.com/AksharP5/cohall/issues/797)) ([0c286dd](https://github.com/AksharP5/cohall/commit/0c286dd19a272893d1734f07aa27243c0c5d6296))

## [0.17.13](https://github.com/AksharP5/cohall/compare/v0.17.12...v0.17.13) (2026-12-31)


### Bug Fixes

* keep the task ID when a wait fails after submission ([#794](https://github.com/AksharP5/cohall/issues/794)) ([5ae9d18](https://github.com/AksharP5/cohall/commit/5ae9d18fc2f702acb45d3df4d1f2bed7ab8de07a))


### Performance Improvements

* **relay:** skip finished history when listing active tasks ([#793](https://github.com/AksharP5/cohall/issues/793)) ([1ddf7c4](https://github.com/AksharP5/cohall/commit/1ddf7c465f4d1e1fa33e332e157bdf4a789448a6))

## [0.17.12](https://github.com/AksharP5/cohall/compare/v0.17.11...v0.17.12) (2026-12-30)


### Bug Fixes

* **providers:** stop Mac tasks from failing on accented text ([#791](https://github.com/AksharP5/cohall/issues/791)) ([dc91d57](https://github.com/AksharP5/cohall/commit/dc91d578ce7fa032f00be3c1267ce11fa731fafd))
* **service:** let containers read files that Linux tasks create ([#789](https://github.com/AksharP5/cohall/issues/789)) ([4cdcfdf](https://github.com/AksharP5/cohall/commit/4cdcfdf368222419be088a42c878cb5d2a273f39))

## [0.17.11](https://github.com/AksharP5/cohall/compare/v0.17.10...v0.17.11) (2026-12-30)


### Bug Fixes

* **service:** let tasks on Linux use ssh and the shared temp folder ([#786](https://github.com/AksharP5/cohall/issues/786)) ([48baf1a](https://github.com/AksharP5/cohall/commit/48baf1a907c472372c85c643e8f3bb428ddcb544))

## [0.17.10](https://github.com/AksharP5/cohall/compare/v0.17.9...v0.17.10) (2026-12-30)


### Bug Fixes

* **device:** keep a rerun after a crash from repeating finished steps ([#784](https://github.com/AksharP5/cohall/issues/784)) ([f686c43](https://github.com/AksharP5/cohall/commit/f686c43e608be7d6240dd767b1c653c340226972))

## [0.17.9](https://github.com/AksharP5/cohall/compare/v0.17.8...v0.17.9) (2026-12-30)


### Bug Fixes

* **device:** stop rerunning a task that keeps taking its worker down ([#782](https://github.com/AksharP5/cohall/issues/782)) ([3ca780e](https://github.com/AksharP5/cohall/commit/3ca780e3f6694aa47928615b62b39a09902df806))

## [0.17.8](https://github.com/AksharP5/cohall/compare/v0.17.7...v0.17.8) (2026-12-30)


### Bug Fixes

* **cli:** say how to get a first worker online when no devices are visible ([#778](https://github.com/AksharP5/cohall/issues/778)) ([2875deb](https://github.com/AksharP5/cohall/commit/2875debf5fa0670ee28cadf4556d02795d1cded8))
* **cli:** say when a command is waiting for the relay to come back ([#780](https://github.com/AksharP5/cohall/issues/780)) ([6c13f38](https://github.com/AksharP5/cohall/commit/6c13f3891a7a99525a196900d44bc3444e2c3e6e))


### Performance Improvements

* **service:** run agents at full speed on macOS and Windows ([#781](https://github.com/AksharP5/cohall/issues/781)) ([43ac5b9](https://github.com/AksharP5/cohall/commit/43ac5b984337c1c621866efa0cf2b4d01d512ee0))

## [0.17.7](https://github.com/AksharP5/cohall/compare/v0.17.6...v0.17.7) (2026-12-30)


### Bug Fixes

* **providers:** stop an agent's commands on Linux without ps ([#774](https://github.com/AksharP5/cohall/issues/774)) ([4c157cc](https://github.com/AksharP5/cohall/commit/4c157cca9aec80b9e99916c6593c91b3d951b7b9))
* **setup:** say setup is saved when the worker service can't be installed ([#775](https://github.com/AksharP5/cohall/issues/775)) ([df8ab7c](https://github.com/AksharP5/cohall/commit/df8ab7cc7bbef71eec7cccbbbecac76ac78c36ae))
* **upgrade:** keep agents' Cohall skill current ([#777](https://github.com/AksharP5/cohall/issues/777)) ([7797bcd](https://github.com/AksharP5/cohall/commit/7797bcd4d88d68f0c9b6318eb41a845e9f840cee))

## [0.17.6](https://github.com/AksharP5/cohall/compare/v0.17.5...v0.17.6) (2026-12-30)


### Bug Fixes

* **cli:** say which ID, option or file is wrong ([#770](https://github.com/AksharP5/cohall/issues/770)) ([abdfe5e](https://github.com/AksharP5/cohall/commit/abdfe5e890a14d76a9cd3105cdf80c6dad54fbaa))
* **cli:** show the task ID when a waiting command is stopped ([#773](https://github.com/AksharP5/cohall/issues/773)) ([efb04bf](https://github.com/AksharP5/cohall/commit/efb04bf908fe016d8d95dd35ff98ff9135426d88))
* **device:** return usable files when another one can't be sent ([#772](https://github.com/AksharP5/cohall/issues/772)) ([ffd2966](https://github.com/AksharP5/cohall/commit/ffd2966b7034afe9f9feab87032698f95bdaa6c0))
* **setup:** accept ~ paths and explain unknown providers ([#768](https://github.com/AksharP5/cohall/issues/768)) ([05ba1e6](https://github.com/AksharP5/cohall/commit/05ba1e67b2060becb7afba16ceb2e1f960be8e7a))

## [0.17.5](https://github.com/AksharP5/cohall/compare/v0.17.4...v0.17.5) (2026-12-30)


### Bug Fixes

* **doctor:** say why the relay can't be reached ([#765](https://github.com/AksharP5/cohall/issues/765)) ([c86ce27](https://github.com/AksharP5/cohall/commit/c86ce27d8e7434244e334bc16858b2e08ecee70a))


### Performance Improvements

* **mcp:** start agents' Cohall tools four times faster ([#767](https://github.com/AksharP5/cohall/issues/767)) ([1443511](https://github.com/AksharP5/cohall/commit/1443511368a285e78c6bdf3ba19da8e9c66fd5da))

## [0.17.4](https://github.com/AksharP5/cohall/compare/v0.17.3...v0.17.4) (2026-12-30)


### Bug Fixes

* **mcp:** keep an agent's questions and progress on its own task ([#762](https://github.com/AksharP5/cohall/issues/762)) ([c1c8f2b](https://github.com/AksharP5/cohall/commit/c1c8f2b083617db7ecb5fff9e55306126d7a30e4))
* **providers:** let Claude Code update its task when cohall isn't on PATH ([#761](https://github.com/AksharP5/cohall/issues/761)) ([65148fb](https://github.com/AksharP5/cohall/commit/65148fb0bb9b0b81f87791274cfb9a56b3110a52))
* **relay:** say when the relay's disk is full ([#759](https://github.com/AksharP5/cohall/issues/759)) ([8e73ac3](https://github.com/AksharP5/cohall/commit/8e73ac3f3cb2d683822dbaa65b0db6e8926696fd))
* **setup:** say when a worker connects and which relay can't be reached ([#757](https://github.com/AksharP5/cohall/issues/757)) ([4bb9431](https://github.com/AksharP5/cohall/commit/4bb943187ed386dd4a31234c7e61aad19fd364f8))
* **worker:** say when a task's workspace no longer exists ([#760](https://github.com/AksharP5/cohall/issues/760)) ([3b3ede0](https://github.com/AksharP5/cohall/commit/3b3ede02f9a86ade941a159ef5b121b32bcbd6fa))


### Performance Improvements

* **mcp:** make the tool list agents load 21% smaller ([#764](https://github.com/AksharP5/cohall/issues/764)) ([2a4a6c8](https://github.com/AksharP5/cohall/commit/2a4a6c8432c9e5791bfe8f85da4c19007403b116))

## [0.17.3](https://github.com/AksharP5/cohall/compare/v0.17.2...v0.17.3) (2026-12-30)


### Bug Fixes

* **device:** give agents a cohall command that works without PATH ([#753](https://github.com/AksharP5/cohall/issues/753)) ([efc4338](https://github.com/AksharP5/cohall/commit/efc4338d03f735e7b58e1fc8249a2c5a44c4fd4f))
* **mcp:** let sandboxed Codex workers ask questions and report progress ([#752](https://github.com/AksharP5/cohall/issues/752)) ([069d8f8](https://github.com/AksharP5/cohall/commit/069d8f833b21768838741a18b6fb7e709420492d))
* **providers:** let Claude Code return files and ask questions ([#750](https://github.com/AksharP5/cohall/issues/750)) ([615c3a9](https://github.com/AksharP5/cohall/commit/615c3a90a3d169010cd2ebfc37382af3c09d0f91))
* **upgrade:** find Bun's global packages from a service ([#755](https://github.com/AksharP5/cohall/issues/755)) ([fe69dd9](https://github.com/AksharP5/cohall/commit/fe69dd9c2ca2cfbff64389d472ea63c83d30907e))
* **upgrade:** support pnpm 12 ([#754](https://github.com/AksharP5/cohall/issues/754)) ([80b9210](https://github.com/AksharP5/cohall/commit/80b9210cf6d79493401d3dbbd7c95872db25ee80))

## [0.17.2](https://github.com/AksharP5/cohall/compare/v0.17.1...v0.17.2) (2026-12-30)


### Bug Fixes

* **device:** notice a dead relay connection after the clock moves back ([#749](https://github.com/AksharP5/cohall/issues/749)) ([6da0ce4](https://github.com/AksharP5/cohall/commit/6da0ce44a03b338748b8d9c887875416e1718968))
* **relay:** accept pairing through proxies that hide the request size ([#747](https://github.com/AksharP5/cohall/issues/747)) ([ef69c45](https://github.com/AksharP5/cohall/commit/ef69c459ad6109320d364592706e876e3d71f584))
* **relay:** say why a second worker with the same pairing is refused ([#745](https://github.com/AksharP5/cohall/issues/745)) ([88bf276](https://github.com/AksharP5/cohall/commit/88bf2762e022614c24fab67a90c8079e0dac2537))
* **windows:** restart a crashed worker and hide its window ([#748](https://github.com/AksharP5/cohall/issues/748)) ([8ccc6e6](https://github.com/AksharP5/cohall/commit/8ccc6e6605ef1f46e246155e2b40719ac150d15e))

## [0.17.1](https://github.com/AksharP5/cohall/compare/v0.17.0...v0.17.1) (2026-12-30)


### Bug Fixes

* **cli:** say which Node.js Cohall needs when an old one fails ([#736](https://github.com/AksharP5/cohall/issues/736)) ([0ab0eed](https://github.com/AksharP5/cohall/commit/0ab0eed8cfb839ca7e3bf7a5dd4c31fc7c51e13b))
* **codex:** say how to sign in when a task fails because Codex is signed out ([#733](https://github.com/AksharP5/cohall/issues/733)) ([105e68e](https://github.com/AksharP5/cohall/commit/105e68e52f1f9859714346603c955197d72117e1))
* **device:** notice a dead relay connection within seconds ([#742](https://github.com/AksharP5/cohall/issues/742)) ([d80083f](https://github.com/AksharP5/cohall/commit/d80083f4e9e6f7656c41dc9572aaa9519eb9b0b9))
* **providers:** keep the end of an agent's error output, where the reason is ([#732](https://github.com/AksharP5/cohall/issues/732)) ([a5f7c0c](https://github.com/AksharP5/cohall/commit/a5f7c0c28ede18c8a774ed2fc17042d518ff7157))
* **relay:** check the credential before receiving a large request ([#739](https://github.com/AksharP5/cohall/issues/739)) ([0b028fc](https://github.com/AksharP5/cohall/commit/0b028fc9744f877729de2d344cab13f15515a9d3))
* **relay:** let workers connect while idle strangers fill the connection limit ([#738](https://github.com/AksharP5/cohall/issues/738)) ([345ddfa](https://github.com/AksharP5/cohall/commit/345ddfa6de90673f3b15548f4e604be5f8b51573))
* **send:** refuse a bot name that another computer's bot uses as its ID ([#737](https://github.com/AksharP5/cohall/issues/737)) ([c2e08c5](https://github.com/AksharP5/cohall/commit/c2e08c597225b378d7f962ba5b0bda9e4a9ed3e4))
* **service:** find coding agents installed outside the usual folders ([#735](https://github.com/AksharP5/cohall/issues/735)) ([70173f5](https://github.com/AksharP5/cohall/commit/70173f5126c31857e2948efb0fe831ef2d7d053e))
* **service:** warn that logging out stops the worker only when it does ([#740](https://github.com/AksharP5/cohall/issues/740)) ([b8ce1fe](https://github.com/AksharP5/cohall/commit/b8ce1feaafb1d8535fd72935d1371878e8742ca9))

## [0.17.0](https://github.com/AksharP5/cohall/compare/v0.16.18...v0.17.0) (2026-12-30)


### Features

* **cli:** list sent tasks and clear an inbox backlog in one command ([#720](https://github.com/AksharP5/cohall/issues/720)) ([a010745](https://github.com/AksharP5/cohall/commit/a01074598756e615a74f4c0b73d29c4a535f43c4))


### Bug Fixes

* **cli:** report a full disk instead of exiting successfully with missing output ([#725](https://github.com/AksharP5/cohall/issues/725)) ([29a05c7](https://github.com/AksharP5/cohall/commit/29a05c77a3a8bbae5217bf957644851e3e76a656))
* **device:** log each relay outage once and say when the relay did not answer ([#731](https://github.com/AksharP5/cohall/issues/731)) ([e5e1462](https://github.com/AksharP5/cohall/commit/e5e1462b1c27be19930a3518f3aa5f0041117963))
* **device:** return a finished answer when a leftover helper keeps the output open ([#727](https://github.com/AksharP5/cohall/issues/727)) ([5a33fb1](https://github.com/AksharP5/cohall/commit/5a33fb171e7a343640c7846d786e63740563b441))
* explain a lost relay connection to the sender and in the worker's log ([#730](https://github.com/AksharP5/cohall/issues/730)) ([2efe1c5](https://github.com/AksharP5/cohall/commit/2efe1c5d39550ca5df10e24792c84e4b2c489ea7))
* **mcp:** keep a long thread from filling an agent's context ([#723](https://github.com/AksharP5/cohall/issues/723)) ([5172d96](https://github.com/AksharP5/cohall/commit/5172d96e8c12ef323abbab1eec5565dbc2b08ae6))
* **mcp:** reject misspelled arguments before they send work to the wrong device ([#724](https://github.com/AksharP5/cohall/issues/724)) ([747c698](https://github.com/AksharP5/cohall/commit/747c6980f77b25fcbf19e5044a3135baec27ebb9))
* **relay:** keep working credentials in the session list after many newer pairings ([#728](https://github.com/AksharP5/cohall/issues/728)) ([a2f9850](https://github.com/AksharP5/cohall/commit/a2f9850092560ed15d495927c56761d89b0dca72))
* **tasks:** let a follow-up continue after the first turn fails ([#726](https://github.com/AksharP5/cohall/issues/726)) ([6335246](https://github.com/AksharP5/cohall/commit/6335246b15e915ec515316d6931afba95c06054c))


### Performance Improvements

* **cli:** start commands that call the relay 25% faster ([#722](https://github.com/AksharP5/cohall/issues/722)) ([33f8d44](https://github.com/AksharP5/cohall/commit/33f8d448823b34e31df4236a03345112e18aa2d5))

## [0.16.18](https://github.com/AksharP5/cohall/compare/v0.16.17...v0.16.18) (2026-12-29)

- **Check one upgrade.** As the relay owner, run `cohall upgrades <operation-id>` with the ID printed by `cohall upgrade`. You can look up any retained request, including ones outside the 50 most recent results. Check `cohall versions` to confirm the worker has restarted.
- **Preview remote upgrades.** With the CLI and relay updated, `cohall upgrade --all --dry-run` and `cohall upgrade --device <device-id> --dry-run` report a conflict if a selected worker already has an upgrade assigned or running. A preview leaves the queue alone. The existing limit for `--all` is 256 registered workers, including offline ones.
- **Fewer requests for large lists.** With both sides updated, `cohall versions` reads up to 2,048 workers per request. A test with 5,000 workers took three requests, down from 20.
- **Read a result again.** When the relay confirms there is nothing in your inbox to clear, `cohall wait` and MCP’s `wait_task` skip the inbox update. This also applies when you retry `delegate` with the same request ID.

[Upgrade the CLI and relay](https://github.com/AksharP5/cohall/blob/v0.16.18/docs/upgrade.md). Existing workers can stay paired.

## [0.16.17](https://github.com/AksharP5/cohall/compare/v0.16.16...v0.16.17) (2026-12-29)

- **Command help.** Run `cohall send --help` or `cohall help send` for the syntax, options and an example. Nested commands work too, including `cohall relay backup --help`. Use `cohall --help` for the full list.
- **Device watch.** In `cohall devices --watch`, workers with queued or running tasks now appear above idle workers. Offline workers with unfinished work, open questions and cancellations still come first. When the relay confirms the list is unchanged, the terminal reuses the pages and updates the clock and queue ages. Piped JSON still includes every worker you can see.
- **Upgrade progress.** When npm or pnpm reports a missing download (HTTP 404), `cohall upgrade` shows the version and retry delay in your terminal. These notices are off for remote upgrades, agent tasks and redirected output.
- **Worker check-ins.** The relay still verifies every heartbeat. It normally records credential renewals once a minute. Five idle test workers sent 20 heartbeats over four rounds. The relay wrote five renewals, down from 20. Use `cohall devices` for each worker's latest contact and `cohall sessions` for credential expiry.

[Upgrade the CLI and relay](https://github.com/AksharP5/cohall/blob/v0.16.17/docs/upgrade.md). Existing workers can stay paired.

## [0.16.16](https://github.com/AksharP5/cohall/compare/v0.16.15...v0.16.16) (2026-12-29)

- **Resume a wait.** In a terminal, `cohall send` and `cohall delegate` show `cohall wait <task-id>` when they start waiting. Press Ctrl-C and run it later to get the result without resending. Piped and redirected output stays unchanged.
- **Bot availability.** During a reported gateway outage, `cohall bots` and MCP `list_bots` mark cached entries with `"gateway_unavailable": true`. The `status` field describes the worker. Check warnings even if the list is empty.
- **Named targets.** With 500 workers each advertising a bot called Design, looking up `@worker-499/Design` transferred 363 bytes of response data, down from 78,528. Asking for Design alone still returned all matches.
- **Automatic routing.** The relay can skip repeated searches when no worker advertises Xcode or a browser. With 5,000 sleeping test workers and no Xcode, median time to queue another Xcode request fell from 29 ms to 1.9 ms. Starting the CLI and queuing an iOS task took 92 ms, down from 117 ms. With five workers the difference was small.
- **Workspace matching.** The relay resolves the requested Unix path once per automatic task. It still requires a matching workspace and uses Windows path rules for Windows workers.

[Upgrade the relay](https://github.com/AksharP5/cohall/blob/v0.16.16/docs/upgrade.md) for faster routing. Upgrade the CLI and restart the Cohall MCP server for the new output.

## [0.16.15](https://github.com/AksharP5/cohall/compare/v0.16.14...v0.16.15) (2026-12-29)

- **Codex tasks.** If Codex starts a turn and exits without finishing it, Cohall reports failure. To avoid repeating work, Cohall only retries a missing session before Codex writes to stdout.
- **Automatic routing.** The relay can stop searching when it finds the best available worker. With 5,000 sleeping workers and a suitable first match, median time to queue a task fell from 143 ms to 10 ms in a local test. With five connected workers the difference was small.
- **Thread titles.** Clients now show up to 72 Unicode characters from the first prompt, including in older threads. When that task expires, the next retained prompt supplies the automatic title.
- **Piped input.** Use `cohall send "@worker" -` or `cohall delegate -`. The text flags `--prompt-file -`, `--context-file -` and `--message-file -` now read stdin. **If your script reads a file named `-`, use `./-` instead.**
- **PowerShell.** Quote targets like `"@worker"` so PowerShell passes the name to Cohall. The offline follow-up hint now uses the original device ID.
- **Tool availability.** Device listings distinguish finding a browser, Docker CLI or Xcode command from verifying access.

[Upgrade the relay, clients and workers](https://github.com/AksharP5/cohall/blob/v0.16.15/docs/upgrade.md) to pick up all changes.

## [0.16.14](https://github.com/AksharP5/cohall/compare/v0.16.13...v0.16.14) (2026-12-29)

- **Faster `cohall devices --watch` refreshes.** If you watch all workers and the list fits in one response, the relay can skip rebuilding it after routine heartbeats. Each refresh still checks access and picks up status and queue changes. Piped JSON still includes the latest heartbeat times.
- **More reliable session renewal.** If an encrypted relay can’t save a renewal, it now reports a storage error. Previously it could report success even when the save failed.

In a local test with 5,000 registered workers, 500 simulated workers connected and sent heartbeats every 15 seconds. Four terminals refreshed every second. Median time from request to redraw fell from 61 ms on 0.16.13 to 5.2 ms. The difference was small with five workers.

[Upgrade the relay](https://github.com/AksharP5/cohall/blob/v0.16.14/docs/upgrade.md) to get the watch improvement with clients on 0.16.12 or newer.

## [0.16.13](https://github.com/AksharP5/cohall/compare/v0.16.12...v0.16.13) (2026-12-29)

- **Health checks.** `cohall doctor --all` now tells you why a check failed. The top-level `warnings` list counts visible computers affected by each problem, including an unavailable bot gateway. Look in `devices[].warnings` for the details. Scripts that read only the top-level list may now see warnings that previously appeared only under individual devices.
- **Empty device lists.** The watch, health check and task commands now say when your client can’t see any devices. A worker may still need to connect for the first time, or your access may be restricted. [Check the worker and your pairing](https://github.com/AksharP5/cohall/blob/v0.16.13/docs/usage.md#manage-your-computers).

[Update the CLI and relay](https://github.com/AksharP5/cohall/blob/v0.16.13/docs/upgrade.md) for consistent messages. Permissions, task routing and exit codes are unchanged.

## [0.16.12](https://github.com/AksharP5/cohall/compare/v0.16.11...v0.16.12) (2026-12-29)

- **Live device list.** `cohall devices --watch` now checks whether the list changed before downloading it again. With 500 simulated workers, an unchanged refresh dropped from about 27 KB to 281 bytes of response data. The relay still checks access on every request. Piped JSON includes fresh heartbeat times, and lists that require multiple responses still refresh in full.
- **Inbox previews.** `cohall inbox` and `cohall inbox ack` now show text after a NUL separator, such as the second filename in `git diff -z` output. The fix also applies to thread titles for restricted clients. The stored prompts and results were intact.

[Update the relay and CLI](https://github.com/AksharP5/cohall/blob/v0.16.12/docs/upgrade.md) to use both fixes. No configuration changes are required.

## [0.16.11](https://github.com/AksharP5/cohall/compare/v0.16.10...v0.16.11) (2026-12-29)

- **Device lists.** The relay can gzip large device pages. In a test with 500 simulated workers, `cohall devices` transferred 59 KB of response data, down from 372 KB. At 5 Mbps, the median watch refresh took 68 ms, down from 230 ms. A single piped watch on the same machine took about 60 ms longer over local HTTP with Node 24. Pages below 64 KiB stay uncompressed.
- **Small terminals.** `cohall devices --watch` keeps all four counts visible at 24 columns. Below ten rows it drops the title and legend to leave room for urgent work. Press `n` and `p` to turn pages. Piped JSON still includes every worker you can access.
- **Inbox privacy.** After a wait delivers a result, the CLI and MCP now ask the relay to confirm the inbox update with just the task ID and status. Both ends need the update to skip the extra previews. Explicit `cohall inbox ack` and `acknowledge_completion` still return the entry with previews.

[Upgrade the relay and clients](https://github.com/AksharP5/cohall/blob/v0.16.11/docs/upgrade.md) and restart running MCP servers. No configuration changes are required. If you customized the agent skill, compare it with `cohall skill` before replacing it.

## [0.16.10](https://github.com/AksharP5/cohall/compare/v0.16.9...v0.16.10) (2026-12-28)

- **Relay backups.** The startup warning and `cohall relay status` now explain that `cohall relay encrypt` leaves existing backups unchanged. Protect older plaintext copies separately. They still contain task history and the owner token. After conversion, make a new backup and check for `"encrypted": true`.
- **First install.** Some package managers select an older version. Run `cohall --version` before starting a relay. The README and agent setup guide now explain why encrypted storage requires 0.15.0 or newer. Verify `"storage": "encrypted"` with `cohall relay status` on the host.

[Upgrade instructions](https://github.com/AksharP5/cohall/blob/v0.16.10/docs/upgrade.md). No settings need to change. [Converting an existing plaintext relay](https://github.com/AksharP5/cohall/blob/v0.16.10/docs/security.md#encrypt-an-existing-relay) is a separate step.

## [0.16.9](https://github.com/AksharP5/cohall/compare/v0.16.8...v0.16.9) (2026-12-28)

- **Device queues.** `cohall devices --watch` now fits the terminal and keeps offline workers with unfinished work, pending questions and cancellations at the top as space allows. Use `n` and `p` to turn pages or `q` to quit a paged watch. Piped output still includes every worker you can access.
- **Page speed.** The watch reuses its layout until the next refresh or resize. In an 80×24 Linux terminal with 5,000 simulated workers, median page changes took 0.11 ms, down from 2.44 ms in the first paging implementation. With 30 workers the difference was small.
- **Named bots.** An unavailable gateway can leave old names in the list. Cohall now warns you to check `cohall doctor` on the worker before sending.
- **Agent setup.** `cohall integrations` now prints the OpenCode setup command. The quickstart, agent skill and service guides explain pairing permissions, which account to use, how follow-ups choose a worker and what to do after a timeout.
- **Backups.** The recovery guide clarifies that converting a plaintext relay leaves earlier backups readable. Protect those copies separately and check that a fresh backup reports `encrypted: true`.

[Upgrade Cohall](https://github.com/AksharP5/cohall/blob/v0.16.9/docs/upgrade.md) and restart running MCP servers. No configuration changes are required for 0.16.8 users. If you customized the skill, compare it with `cohall skill` before replacing it.

## [0.16.8](https://github.com/AksharP5/cohall/compare/v0.16.7...v0.16.8) (2026-12-28)

- **Threads.** `cohall thread` and MCP now show the latest message even when a long multilingual answer or heavily escaped prompt fills the history preview.
- **Text input.** Save prompts, context, replies and pairing tokens as UTF-8. Cohall rejects invalid bytes instead of changing the text. Use `--attach` for binary files.
- **Provider errors.** Malformed JSON from Codex, Claude Code or OpenCode no longer appears in parse errors. Cohall rejects damaged UTF-8 answers. Check what the provider already did before retrying. A provider's own errors and stderr can still reach the sender.
- **Bots.** `cohall bots` and MCP `list_bots` skip computers with no bots or warnings. Listing one bot on a test relay with 2,000 computers took one request instead of eight. Workers also stop rereading the same task file while they wait for a reply.
- **Live queues.** `cohall devices --watch` can now show fleets whose status takes more than 2 MiB. Update both the relay and CLI to use this fix.

[Upgrade the relay first](https://github.com/AksharP5/cohall/blob/v0.16.8/docs/upgrade.md), then update workers and clients. Restart running MCP servers to load the update. No configuration changes are required.

## [0.16.7](https://github.com/AksharP5/cohall/compare/v0.16.6...v0.16.7) (2026-12-28)

- **Named targets.** The relay skips unrelated computers when the CLI or MCP looks up a name. In a test with 2,000 workers, ASCII names and one bot host, `cohall send @name` needed one discovery request instead of eight. Duplicate names still require a device ID.
- **Interrupted upgrades.** When a restart is pending, `cohall upgrade` uses the first version it finds for `latest`. A second lookup could previously fail or select a different release. If the registry is offline, Cohall can still finish a pending restart for a running service.
- **Diagnostics.** `cohall doctor` starts faster on unpaired and worker-only machines. It skips loading the MCP SDK when there is no client credential to test.

[Upgrade the relay first](https://github.com/AksharP5/cohall/blob/v0.16.7/docs/upgrade.md), then update workers and clients. Reconnect running MCP servers to load the update. No configuration changes are required.

## [0.16.6](https://github.com/AksharP5/cohall/compare/v0.16.5...v0.16.6) (2026-12-28)

- **Follow-ups.** Cohall keeps a coding thread on the last worker used by that provider if it still meets the task’s requirements. Mentioning Xcode or a browser no longer moves the conversation. Use `--target` to choose a computer.
- **Automatic routing.** New tasks and the first turn with a different coding provider prefer connected workers with room. If none can take the task, it can wait for a matching offline worker. With one connected worker and 1,999 offline records, median submission time for a task with a workspace fell from 162 ms to 7 ms in a local test.
- **Finished results.** The CLI and MCP wait up to two seconds for the inbox update after receiving a result. If you get `inbox_warning`, keep the answer. Check `cohall inbox` or `completion_inbox` before acknowledging it.
- **Pairing.** `cohall doctor` flags a worker credential that belongs to a different device. `cohall relay use` checks the pairing before saving a new address. On current relays, both commands can verify access without listing every device.

[Upgrade the relay first](https://github.com/AksharP5/cohall/blob/v0.16.6/docs/upgrade.md), then update workers and clients. Reconnect MCP hosts to load the new version. No configuration changes are required.

## [0.16.5](https://github.com/AksharP5/cohall/compare/v0.16.4...v0.16.5) (2026-12-28)

- **Faster discovery.** `cohall devices` and `cohall bots` fetch larger pages. Listing 500 devices took two requests instead of 32 in a local test. The CLI also reuses the relay connection when it looks up a device and sends a task.
- **Bot routing.** When an API client sends a bot ID without a device, the relay reuses each worker’s bot list. In a local test with 192 simulated workers and 256 bots each, the median time to queue a task after the first lookup fell from 153 ms to 8 ms.
- **Resumed tasks.** After a task resumes, the relay rejects progress notes tagged with the previous turn. Update both the relay and worker for this protection.
- **Windows.** `cohall doctor` is less likely to miss an MCP connection when another program holds the diagnostics file open.

[Upgrade the relay first](https://github.com/AksharP5/cohall/blob/v0.16.5/docs/upgrade.md), then update workers and clients. Restart MCP connections to load the new version. No configuration changes are required.

## [0.16.4](https://github.com/AksharP5/cohall/compare/v0.16.3...v0.16.4) (2026-12-28)

- **Inbox.** Read past 20 open questions without answering or cancelling them. Run `cohall inbox --after <nextCursor>` or pass `nextCursor` as `after` to MCP `completion_inbox`.
- **Routing.** When connected workers tie for a new coding task, Cohall picks the shortest coding queue with room. In a local test with four busy workers and 24 simulated jobs, each took six jobs. Previously, one worker got all 24. The batch finished in 0.83 seconds instead of 3.19 seconds after the workers became free.
- **Restricted clients.** Automatic routing loads only the workers the client can use.
- **Worker status.** Workers report when they start and finish work. A worker reconnecting mid-task stays `busy`.

[Upgrade the relay first](https://github.com/AksharP5/cohall/blob/v0.16.4/docs/upgrade.md), then update workers and clients. Restart MCP connections to use inbox paging. No configuration changes are required.

## [0.16.3](https://github.com/AksharP5/cohall/compare/v0.16.2...v0.16.3) (2026-12-28)

After an [upgrade](https://github.com/AksharP5/cohall/blob/v0.16.3/docs/upgrade.md), run `cohall doctor`. You can now compare the CLI (`version`), running relay (`relay_version`) and local worker (`device_version`) in one report.

On Linux, `cohall upgrade` also recognizes systemd units that run `node /absolute/path/to/cohall.js relay` or `device` directly. Older CLIs can miss these services while installing 0.16.3. If a process still reports the previous version, let active work finish and restart that unit once.

## [0.16.2](https://github.com/AksharP5/cohall/compare/v0.16.1...v0.16.2) (2026-12-28)

[Back up the relay](https://github.com/AksharP5/cohall/blob/v0.16.2/docs/security.md#back-up-and-restore) and upgrade its host first. The first restart builds new indexes and can take longer on large databases. No configuration changes are required.

- **Relay performance.** Restricted clients can read their part of a long thread without scanning other clients' prompts. Checking queues and assigning work on busy devices also reads less data. In local tests with encrypted storage, a restricted history request fell from 329 ms to 2 ms (one visible turn in 500). Listing devices fell from 83 ms to 2 ms with 100 large tasks queued.
- **Diagnostics.** `cohall doctor` checks the size and encoding of the health reply before checking credentials. It reports failed credential checks without quoting server errors. Other commands hide HTTP errors containing the exact credential they sent. Check output for private details before sharing it.
- **MCP.** Cohall cleans up only verified launch records in a private folder. Tools can still work if [host diagnostics](https://github.com/AksharP5/cohall/blob/v0.16.2/docs/integrations.md#verify-the-mcp-host) are unavailable.
- **Windows.** Early Node.js 24 versions could reject unchanged workspaces and attachments. Cohall now checks the open file when Windows omits the drive identifier.
- **Agent setup.** Skill installation starts faster. The [updated skill](https://github.com/AksharP5/cohall/blob/v0.16.2/docs/integrations.md#skill) explains how to resume paused tasks and verify returned files. Compare local edits with `cohall skill` before replacing a copy.

## [0.16.1](https://github.com/AksharP5/cohall/compare/v0.16.0...v0.16.1) (2026-12-27)

### Custom worker supervisors

With `COHALL_EXIT_ON_UPGRADE=1`, a dropped connection during an upgrade could let the old worker start a new task. A worker running 0.16.1 leaves new tasks for its replacement even if it has to reconnect to confirm the upgrade. No settings need to change. Run `cohall versions` to check that the [supervisor restarted the worker](https://github.com/AksharP5/cohall/blob/v0.16.1/docs/upgrade.md#custom-worker-supervisors).

### Bug Fixes

* **device:** leave new tasks for the upgraded worker after reconnecting ([#602](https://github.com/AksharP5/cohall/issues/602)) ([a8604d5](https://github.com/AksharP5/cohall/commit/a8604d535315bda154844d08d5d67fd24d0ab2d5))

## [0.16.0](https://github.com/AksharP5/cohall/compare/v0.15.0...v0.16.0) (2026-12-27)

### Before you upgrade

* **Automatic routing with `--workspace` requires a matching root.** Check `cohall devices`. Work waits for a matching offline computer. If none matches, Cohall creates no task. For an unlisted symlink that resolves inside an allowed root, name the worker with `--target`.
* **Run the relay as the owner of its data folder.** On Linux and macOS, check that the folder is private. Cohall leaves shared folders with files untouched. Unset a blank `COHALL_DATA_DIR` to use the default. [Back up first](https://github.com/AksharP5/cohall/blob/v0.16.0/docs/security.md#back-up-and-restore). Existing pairings and storage encryption settings carry over.
* **Update both the CLI and relay** to retry a role mismatch with the same pairing token. To refresh a standard skill, use `cohall skill install all --replace`. For a customized skill, compare it with `cohall skill` and merge your changes.
* **Custom worker supervisors** that relaunch on exit code 0 can [opt into remote restarts](https://github.com/AksharP5/cohall/blob/v0.16.0/docs/upgrade.md#custom-worker-supervisors) with `COHALL_EXIT_ON_UPGRADE=1`. Restart the worker once to pick up this setting.

### Features

* **device:** let custom supervisors restart workers after remote upgrades ([#597](https://github.com/AksharP5/cohall/issues/597)) ([455b7ea](https://github.com/AksharP5/cohall/commit/455b7eaffe4c28fa051eaf3e93827fc928c7b7f2))


### Bug Fixes

* **auth:** keep pairing tokens usable after a role mismatch ([#589](https://github.com/AksharP5/cohall/issues/589)) ([ef7f020](https://github.com/AksharP5/cohall/commit/ef7f020db7497a1845ff406923b01897f61500c7))
* **cli:** find the running user relay when status has no local database ([#588](https://github.com/AksharP5/cohall/issues/588)) ([a7ddd37](https://github.com/AksharP5/cohall/commit/a7ddd379f63709fb6bf77e5f54410b489ed60224))
* **cli:** keep inline values out of unknown option errors ([#598](https://github.com/AksharP5/cohall/issues/598)) ([d8d9b2a](https://github.com/AksharP5/cohall/commit/d8d9b2a1f0cbe9d0a593529de3f8013ea8409a5e))
* **cli:** keep worker-only pairing when settings change ([#596](https://github.com/AksharP5/cohall/issues/596)) ([f52da4d](https://github.com/AksharP5/cohall/commit/f52da4d8c7b67d31e8496ea25b8206672aa31e8d))
* **cli:** preserve custom agent skills during setup ([#585](https://github.com/AksharP5/cohall/issues/585)) ([80bfe38](https://github.com/AksharP5/cohall/commit/80bfe383c69d51e6b653d3ab4c9d8aaaf3523611))
* **privacy:** keep malformed credentials and JSON out of diagnostics ([#593](https://github.com/AksharP5/cohall/issues/593)) ([679f72e](https://github.com/AksharP5/cohall/commit/679f72ec734d355b62e94d453a55248d5a7d1973))
* **relay:** leave shared folders untouched during setup ([#599](https://github.com/AksharP5/cohall/issues/599)) ([01f9099](https://github.com/AksharP5/cohall/commit/01f9099eb997e24d16307e744daeb6e323b5cb2e))
* **relay:** require a matching workspace before automatic routing ([#594](https://github.com/AksharP5/cohall/issues/594)) ([957052a](https://github.com/AksharP5/cohall/commit/957052a87f2829351fdbbfe1a3077fa0f20320a2))
* **relay:** retain child replies until the parent finishes ([#591](https://github.com/AksharP5/cohall/issues/591)) ([facde8f](https://github.com/AksharP5/cohall/commit/facde8f46cdf0c5556c6405cb5ee893d351c9ff9))
* **relay:** show available providers when the requested one is missing ([#592](https://github.com/AksharP5/cohall/issues/592)) ([2e6bbd0](https://github.com/AksharP5/cohall/commit/2e6bbd0cccadf891ca837531ad48126bb63b038d))


### Performance Improvements

* **cli:** start local relay commands without loading the network client ([#587](https://github.com/AksharP5/cohall/issues/587)) ([85c4f94](https://github.com/AksharP5/cohall/commit/85c4f94db816581f56a7579316596405ddd2694f))
* **relay:** count restricted usage without reading task contents ([#600](https://github.com/AksharP5/cohall/issues/600)) ([65c8253](https://github.com/AksharP5/cohall/commit/65c8253e3340e2259774b89b13881308f9821054))
* **relay:** look up a restricted thread without reading every prompt ([#590](https://github.com/AksharP5/cohall/issues/590)) ([f3911c9](https://github.com/AksharP5/cohall/commit/f3911c907711ad8ac117fc039e33e15b0946b633))

## [0.15.0](https://github.com/AksharP5/cohall/compare/v0.14.9...v0.15.0) (2026-12-27)

### Before you upgrade

* **New relays encrypt history and backups.** Run `cohall relay status` on the host. Save the key file separately from your backups. Anyone who loses both the key and its copy loses access to that history.
* **Existing relays stay plaintext until you convert them.** Back up on private encrypted storage, test the restore, then stop the relay and run `cohall relay encrypt` as the relay user. [Follow the conversion guide](https://github.com/AksharP5/cohall/blob/v0.15.0/docs/security.md#encrypt-an-existing-relay). Existing pairings and retention settings keep working.
* **Platform support.** Encrypted relays and restores need x64 or ARM64 Linux (glibc 2.34+ or musl), macOS or Windows. Stop a Windows relay before upgrading. Bundled native drivers bring the package to about 11 MB downloaded and 23 MB installed.

### Features

* **auth:** let owners limit a paired client to its own tasks and selected workers ([#583](https://github.com/AksharP5/cohall/issues/583)) ([bb554de](https://github.com/AksharP5/cohall/commit/bb554deb9453dfded4c7b78f1a8a9f79d846ed6d))
* **relay:** encrypt task history and backups on new relays ([#584](https://github.com/AksharP5/cohall/issues/584)) ([2f36fa6](https://github.com/AksharP5/cohall/commit/2f36fa6750de1a22174fdf93cc1c65c1f63493e5))
* **relay:** expire finished tasks after a configurable number of days ([#582](https://github.com/AksharP5/cohall/issues/582)) ([f1946aa](https://github.com/AksharP5/cohall/commit/f1946aaacce4f375433fb5847d1a475b86eaafde))


### Bug Fixes

* **relay:** omit unused SQLite pages from backups ([#579](https://github.com/AksharP5/cohall/issues/579)) ([0473720](https://github.com/AksharP5/cohall/commit/0473720441fee6dfb3fe0b068222d0360f64523a))

## [0.14.9](https://github.com/AksharP5/cohall/compare/v0.14.8...v0.14.9) (2026-12-27)


### Bug Fixes

* **upgrade:** finish downloads when npm lists a release early ([#576](https://github.com/AksharP5/cohall/issues/576)) ([4d32200](https://github.com/AksharP5/cohall/commit/4d32200d0256ee0d68f7e862ba556f0d39d1206b))

## [0.14.8](https://github.com/AksharP5/cohall/compare/v0.14.7...v0.14.8) (2026-12-27)


### Bug Fixes

* **mcp:** resume host diagnostics after a Windows file lock clears ([#567](https://github.com/AksharP5/cohall/issues/567)) ([b83a0a9](https://github.com/AksharP5/cohall/commit/b83a0a97a8f025021eb44761e9db36b542f204b8))
* **providers:** keep cancellation grace periods steady across clock changes ([#563](https://github.com/AksharP5/cohall/issues/563)) ([3d9938c](https://github.com/AksharP5/cohall/commit/3d9938c56d36c7d9fdbfaf81245c95117a53a1d7))
* **worker:** keep Unicode replies and file warnings within 128 KiB ([#570](https://github.com/AksharP5/cohall/issues/570)) ([beb3063](https://github.com/AksharP5/cohall/commit/beb3063b61b342cf7ea5c6b1e67baf0e265a8d07))
* **worker:** respect the relay's session after a restore ([#569](https://github.com/AksharP5/cohall/issues/569)) ([408336e](https://github.com/AksharP5/cohall/commit/408336e45bf3febf611bd4fb9ee85a5bd610ea4d))


### Performance Improvements

* **providers:** keep cancellation scans linear on busy hosts ([#575](https://github.com/AksharP5/cohall/issues/575)) ([ed55caa](https://github.com/AksharP5/cohall/commit/ed55caaa6ed8012088fe13967c030497df36c437))
* **providers:** read complete JSON events without copying each line ([#571](https://github.com/AksharP5/cohall/issues/571)) ([6e1916b](https://github.com/AksharP5/cohall/commit/6e1916b860e2c0996490c0e72d52deaa7728bcba))
* **relay:** keep upgrade history bounded and fast to list ([#565](https://github.com/AksharP5/cohall/issues/565)) ([72238ae](https://github.com/AksharP5/cohall/commit/72238ae995d356edfc12be95fcfc4dab2e681fee))
* **relay:** stop rereading task payloads on worker updates ([#572](https://github.com/AksharP5/cohall/issues/572)) ([04945d1](https://github.com/AksharP5/cohall/commit/04945d19063d6e7d7a97413045e9384ab4a310aa))
* **worker:** avoid exceptions for missing executables on PATH ([#574](https://github.com/AksharP5/cohall/issues/574)) ([d6b4116](https://github.com/AksharP5/cohall/commit/d6b4116805934def9d4293b377471258f949fbc0))
* **worker:** encode completed task replies once before sending ([#566](https://github.com/AksharP5/cohall/issues/566)) ([5469b9f](https://github.com/AksharP5/cohall/commit/5469b9fea1dbe45f562e5587ad88cbd2b2ed6764))

## [0.14.7](https://github.com/AksharP5/cohall/compare/v0.14.6...v0.14.7) (2026-12-27)


### Performance Improvements

* **relay:** deliver queued tasks faster when busy workers reconnect ([#561](https://github.com/AksharP5/cohall/issues/561)) ([3d3ad10](https://github.com/AksharP5/cohall/commit/3d3ad10e5aa8789af43e7db76bb820b4c5b6d14c))
* **relay:** skip finished tasks when recovering after a restart ([#558](https://github.com/AksharP5/cohall/issues/558)) ([79dc541](https://github.com/AksharP5/cohall/commit/79dc541a44200f08ef62f7419cb1b4bf32c9ce70))

## [0.14.6](https://github.com/AksharP5/cohall/compare/v0.14.5...v0.14.6) (2026-12-27)


### Bug Fixes

* **relay:** keep unfinished upgrades visible on fleets over 50 devices ([#557](https://github.com/AksharP5/cohall/issues/557)) ([60f470e](https://github.com/AksharP5/cohall/commit/60f470e5531ac3490d7fa885a6aca4c30a26c0f0))


### Performance Improvements

* **relay:** speed up repeated bot lookups on large fleets ([#553](https://github.com/AksharP5/cohall/issues/553)) ([beb3960](https://github.com/AksharP5/cohall/commit/beb396035fe1b40dca3daa39b9f7cbd02fc8e359))
* **worker:** download both task attachments at once ([#556](https://github.com/AksharP5/cohall/issues/556)) ([3f05360](https://github.com/AksharP5/cohall/commit/3f053609c5ebf7f47425c879932db0c058342b2d))

## [0.14.5](https://github.com/AksharP5/cohall/compare/v0.14.4...v0.14.5) (2026-12-27)


### Bug Fixes

* **cli:** retry versions once after a lost connection ([#552](https://github.com/AksharP5/cohall/issues/552)) ([9ee8447](https://github.com/AksharP5/cohall/commit/9ee844747c1fe1292763a2c772b6607924b75a7e))
* **doctor:** report failed device credential checks ([#547](https://github.com/AksharP5/cohall/issues/547)) ([17cecee](https://github.com/AksharP5/cohall/commit/17cecee7644aebd333f0253aa34cb138413ae918))


### Performance Improvements

* **client:** sort device lists with one key per name ([#548](https://github.com/AksharP5/cohall/issues/548)) ([2e77feb](https://github.com/AksharP5/cohall/commit/2e77febf34a19d54add9eb940bdb4fa10e755489))
* **doctor:** run local checks while waiting for the relay ([#549](https://github.com/AksharP5/cohall/issues/549)) ([f9f69fc](https://github.com/AksharP5/cohall/commit/f9f69fc162a3dce20e935b2e6f832b81df8dea77))

## [0.14.4](https://github.com/AksharP5/cohall/compare/v0.14.3...v0.14.4) (2026-12-27)


### Bug Fixes

* **upgrade:** refresh stale npm metadata before downloading a release ([#545](https://github.com/AksharP5/cohall/issues/545)) ([7ae6fea](https://github.com/AksharP5/cohall/commit/7ae6fea1a968a40a06b779081038c5b5d2ea5cee))

## [0.14.3](https://github.com/AksharP5/cohall/compare/v0.14.2...v0.14.3) (2026-12-27)


### Bug Fixes

* **client:** keep worker questions working when the relay restarts during lookup ([#542](https://github.com/AksharP5/cohall/issues/542)) ([88c71d5](https://github.com/AksharP5/cohall/commit/88c71d510284b9d3092ba684dd027745bd5e6ba0))


### Performance Improvements

* **mcp:** keep bot rosters out of device discovery ([#541](https://github.com/AksharP5/cohall/issues/541)) ([fd79ae4](https://github.com/AksharP5/cohall/commit/fd79ae4cbe4df16a4624ea7a0831fdf2cdf360a6))
* **protocol:** speed up validation of file attachments ([#540](https://github.com/AksharP5/cohall/issues/540)) ([bf6af40](https://github.com/AksharP5/cohall/commit/bf6af40b204641a619c785ddccdad7907d925d9b))
* **relay:** send task results and attachments directly over HTTP ([#538](https://github.com/AksharP5/cohall/issues/538)) ([cd77d4e](https://github.com/AksharP5/cohall/commit/cd77d4ef2aa4dccc4750f581d883fe5906069910))

## [0.14.2](https://github.com/AksharP5/cohall/compare/v0.14.1...v0.14.2) (2026-12-27)


### Bug Fixes

* **relay:** accept retried answers after a new question arrives ([#534](https://github.com/AksharP5/cohall/issues/534)) ([54f8406](https://github.com/AksharP5/cohall/commit/54f8406c7887fe33515db32e98c70b5f13388d12))


### Performance Improvements

* **relay:** avoid scanning retained history on every completion ([#533](https://github.com/AksharP5/cohall/issues/533)) ([9a1afb0](https://github.com/AksharP5/cohall/commit/9a1afb058ee3b76887e000d3fc1ea4dc3f83ef2b))
* **trace:** keep unrelated bot lists out of CLI and MCP results ([#537](https://github.com/AksharP5/cohall/issues/537)) ([0360d4f](https://github.com/AksharP5/cohall/commit/0360d4fab9ec8cc19c9346cff24b768bcc08ea6f))

## [0.14.1](https://github.com/AksharP5/cohall/compare/v0.14.0...v0.14.1) (2026-12-27)


### Bug Fixes

* **cli:** keep answers, questions, and status checks working through a relay restart ([#530](https://github.com/AksharP5/cohall/issues/530)) ([5dc53a5](https://github.com/AksharP5/cohall/commit/5dc53a5b2e5d6a03452f943c1093ab52e08c7899))

## [0.14.0](https://github.com/AksharP5/cohall/compare/v0.13.0...v0.14.0) (2026-12-26)


### Features

* **upgrade:** let the relay owner upgrade one worker by device ID ([#501](https://github.com/AksharP5/cohall/issues/501)) ([b2fb913](https://github.com/AksharP5/cohall/commit/b2fb91334effffd4d04f0e8e3236ea69e884a5ea))


### Bug Fixes

* **bots:** keep UUID-qualified targets bound to the exact bot ID ([#452](https://github.com/AksharP5/cohall/issues/452)) ([92724f8](https://github.com/AksharP5/cohall/commit/92724f8d36db7d0f56621698a6d080e37aafc3b9))
* **cli:** name devices after their hostname when configured before pairing ([#526](https://github.com/AksharP5/cohall/issues/526)) ([2f76f2b](https://github.com/AksharP5/cohall/commit/2f76f2b6cd1429a257923b9f6003c2aa90b3c2c0))
* **cli:** prompt for the pairing token when joining from a terminal ([#525](https://github.com/AksharP5/cohall/issues/525)) ([9805d5c](https://github.com/AksharP5/cohall/commit/9805d5c20c8b8d030830670b267257b8330519f5))
* **cli:** reject invalid relay health responses and flag unavailable bot gateways ([#464](https://github.com/AksharP5/cohall/issues/464)) ([4fdbf2d](https://github.com/AksharP5/cohall/commit/4fdbf2d0c4f93fee9c45071da5785ebcea8110ef))
* **delegation:** reject ambiguous bot targets across slash-separated names ([#503](https://github.com/AksharP5/cohall/issues/503)) ([7870e02](https://github.com/AksharP5/cohall/commit/7870e027266cc40ac59e95f595fd76dff7cd9e0b))
* **device:** acknowledge deadlines when providers fail after wake ([#472](https://github.com/AksharP5/cohall/issues/472)) ([d396de8](https://github.com/AksharP5/cohall/commit/d396de8ff6b3ce22a40ee57aa50fef1fcd8f130b))
* **device:** enforce bot reply deadlines and move receipt cleanup off the task path ([#462](https://github.com/AksharP5/cohall/issues/462)) ([7267e91](https://github.com/AksharP5/cohall/commit/7267e917fb3265cdf755971e9041a58527817077))
* **device:** keep local bot gateways reachable through proxy changes and restarts ([#461](https://github.com/AksharP5/cohall/issues/461)) ([8704553](https://github.com/AksharP5/cohall/commit/8704553addc4bded45338a8874b9a3e11fe8e1aa))
* **device:** keep worker progress and questions working after client-only pairing ([#465](https://github.com/AksharP5/cohall/issues/465)) ([255fdbd](https://github.com/AksharP5/cohall/commit/255fdbd44881aae2be091c28eec83440c7068161))
* **device:** use owner or worker credentials for task updates ([#479](https://github.com/AksharP5/cohall/issues/479)) ([9d507b4](https://github.com/AksharP5/cohall/commit/9d507b4b8e36d5c189c8f6229514b920c35b59df))
* **history:** keep recent task IDs visible on large handoffs ([#507](https://github.com/AksharP5/cohall/issues/507)) ([42bafb1](https://github.com/AksharP5/cohall/commit/42bafb1e412977691aaf0e9cbb60edc08647804a))
* **mcp:** avoid repeated Windows file conflicts during diagnostics updates ([#499](https://github.com/AksharP5/cohall/issues/499)) ([426aa2f](https://github.com/AksharP5/cohall/commit/426aa2f7559ba41e824fd05b98c2beb52e7d2692))
* **opencode:** deliver long prompts in full ([#528](https://github.com/AksharP5/cohall/issues/528)) ([66ce03d](https://github.com/AksharP5/cohall/commit/66ce03d22aac9f8ef8c0204266868d6d034ec993))
* **opencode:** keep interrupted compactions from looking like completed work ([#484](https://github.com/AksharP5/cohall/issues/484)) ([01d7608](https://github.com/AksharP5/cohall/commit/01d7608d38f69814ab8eb1fddc0c79b74060eb66))
* **opencode:** stop reporting abandoned work as finished ([#529](https://github.com/AksharP5/cohall/issues/529)) ([1438f3b](https://github.com/AksharP5/cohall/commit/1438f3b2c3ea7795cf12fb88562d9ca96b0b6165))
* **opencode:** stop session lookup before releasing the worker ([#453](https://github.com/AksharP5/cohall/issues/453)) ([690017f](https://github.com/AksharP5/cohall/commit/690017f4a7da9ad69d94d32d390c6ac92371c920))
* **pairing:** keep the selected profile while setup waits for input ([#471](https://github.com/AksharP5/cohall/issues/471)) ([370a377](https://github.com/AksharP5/cohall/commit/370a377a0be55973ee2ce1dee476ba7027011458))
* **pairing:** reject an empty role list before creating a pairing ([#458](https://github.com/AksharP5/cohall/issues/458)) ([7935c70](https://github.com/AksharP5/cohall/commit/7935c707aa835939feb514627fbe047be7b8875e))
* **pairing:** validate new profiles before creating directories ([#473](https://github.com/AksharP5/cohall/issues/473)) ([5f4bead](https://github.com/AksharP5/cohall/commit/5f4beadc9aecda421655dfe7fead3142ecbb76f7))
* **pairing:** validate settings and protect linked profiles before saving credentials ([#467](https://github.com/AksharP5/cohall/issues/467)) ([19f388d](https://github.com/AksharP5/cohall/commit/19f388d7a482d864418c917d05a960c0192b2d4d))
* **providers:** keep valid answers when a session ID is empty ([#483](https://github.com/AksharP5/cohall/issues/483)) ([6782886](https://github.com/AksharP5/cohall/commit/67828863870e1f8c5baad5016382ffd7b78fe09d))
* **providers:** report a termination signal when OpenCode exits silently ([#490](https://github.com/AksharP5/cohall/issues/490)) ([b253c62](https://github.com/AksharP5/cohall/commit/b253c627291bc2cf6cc2cbdd33e1103cda71d90e))
* **relay:** cancel task trees before notifying workers ([#477](https://github.com/AksharP5/cohall/issues/477)) ([b9b6b57](https://github.com/AksharP5/cohall/commit/b9b6b57ba9599a23440a1082bf85e7ea53dfe4b7))
* **relay:** close pending connections when forgetting a device ([#448](https://github.com/AksharP5/cohall/issues/448)) ([c483bda](https://github.com/AksharP5/cohall/commit/c483bda13088e4581c17c3068f202bdc91525e9f))
* **relay:** deliver cancellations when a batch retries after storage failure ([#455](https://github.com/AksharP5/cohall/issues/455)) ([e9fbc22](https://github.com/AksharP5/cohall/commit/e9fbc22420549debeeaedec088e0d6dd798d82af))
* **relay:** isolate assignment failures across worker slots ([#487](https://github.com/AksharP5/cohall/issues/487)) ([1142f03](https://github.com/AksharP5/cohall/commit/1142f036a9c40681ac240321c37ea85f4c2ccd70))
* **relay:** keep nested work cancellable when history is pruned ([#456](https://github.com/AksharP5/cohall/issues/456)) ([5324754](https://github.com/AksharP5/cohall/commit/5324754214b381a7587b1fb15abfd60c1a7c6abc))
* **relay:** prevent a second relay from resetting running tasks ([#449](https://github.com/AksharP5/cohall/issues/449)) ([78a5e47](https://github.com/AksharP5/cohall/commit/78a5e4753a928af41660b64d1286b51c4eb83253))
* **relay:** reconcile uncertain assignments before sending more work ([#488](https://github.com/AksharP5/cohall/issues/488)) ([75ba9d9](https://github.com/AksharP5/cohall/commit/75ba9d9a8b95e207a262efa55906ba022f96bb9a))
* **relay:** reconnect after failed cancellation and upgrade sends ([#495](https://github.com/AksharP5/cohall/issues/495)) ([d3dc6eb](https://github.com/AksharP5/cohall/commit/d3dc6ebb31d422ea18e73570880e48c71c5bc9c6))
* **relay:** resume the queue after a failed completion acknowledgement ([#498](https://github.com/AksharP5/cohall/issues/498)) ([59421fc](https://github.com/AksharP5/cohall/commit/59421fc80fad07fd336788675ae1b6a743d1cf48))
* **relay:** retry saved upgrades after a temporary assignment failure ([#510](https://github.com/AksharP5/cohall/issues/510)) ([2c2fd9b](https://github.com/AksharP5/cohall/commit/2c2fd9b50cc162411985ca9bb07cf7cf3e2ece6e))
* **relay:** send work to the active computer when the relay is restarting ([#527](https://github.com/AksharP5/cohall/issues/527)) ([66a5344](https://github.com/AksharP5/cohall/commit/66a534463b56ac6b84ffdc93bba1a25c86c3f90f))
* **relay:** stop resending cancellations after an unmatched worker reply ([#454](https://github.com/AksharP5/cohall/issues/454)) ([d741a81](https://github.com/AksharP5/cohall/commit/d741a81025369d1d8677a4db33f967e2f6287821))
* **routing:** preserve follow-up targets across history pruning ([#478](https://github.com/AksharP5/cohall/issues/478)) ([e3f2c9f](https://github.com/AksharP5/cohall/commit/e3f2c9f70f4472601f836d0bdc3525957bf5e4a2))
* **service:** accept a Windows worker exiting during restart ([#480](https://github.com/AksharP5/cohall/issues/480)) ([2b4056b](https://github.com/AksharP5/cohall/commit/2b4056b34e6be61e5360ac0ef0d8f86feef6e17c))
* **service:** stop only the Windows scheduled task's own worker ([#460](https://github.com/AksharP5/cohall/issues/460)) ([9859477](https://github.com/AksharP5/cohall/commit/9859477ab2f1ff51f851ec603025a7fc704f6095))
* **upgrade:** apply fleet size and version checks consistently ([#457](https://github.com/AksharP5/cohall/issues/457)) ([c52d4ad](https://github.com/AksharP5/cohall/commit/c52d4ad5ba8ff0512c317e9ddabd6c69fb274fcb))
* **upgrade:** explain why a new release can return a 404 ([#445](https://github.com/AksharP5/cohall/issues/445)) ([70d8bf0](https://github.com/AksharP5/cohall/commit/70d8bf0fb9d6ba650cfb509298b09009f8fe34e9))
* **upgrade:** keep pending restarts separate for each global installation ([#459](https://github.com/AksharP5/cohall/issues/459)) ([abb6895](https://github.com/AksharP5/cohall/commit/abb6895d5b3adb945daa4bf8ca98963106c910e3))
* **upgrade:** retry missing release downloads before replacing Cohall ([#468](https://github.com/AksharP5/cohall/issues/468)) ([707110b](https://github.com/AksharP5/cohall/commit/707110b10ff4d508e6d99fca5a4209d1d8864dc0))
* **upgrades:** let active work finish before starting new tasks ([#486](https://github.com/AksharP5/cohall/issues/486)) ([312ec50](https://github.com/AksharP5/cohall/commit/312ec50f92d32cb7df73d906479b064ceb548006))
* **worker:** report failed tasks and upgrades even without an error message ([#491](https://github.com/AksharP5/cohall/issues/491)) ([3166ffd](https://github.com/AksharP5/cohall/commit/3166ffda1a5c83127e33d13fc63be4f7e2d12e7e))


### Performance Improvements

* **bot:** pick up saved replies without waiting for the next poll ([#514](https://github.com/AksharP5/cohall/issues/514)) ([ebaeb4e](https://github.com/AksharP5/cohall/commit/ebaeb4e7b485a827c875ba8998d51b821cca93d3))
* **client:** fetch only the current turn when asking for input ([#520](https://github.com/AksharP5/cohall/issues/520)) ([6958566](https://github.com/AksharP5/cohall/commit/695856640aa07c3eb4e5a55de0ed6057bf162917))
* **client:** skip unrelated bots when resolving named targets ([#517](https://github.com/AksharP5/cohall/issues/517)) ([b3e269c](https://github.com/AksharP5/cohall/commit/b3e269cb78f01ae742b954f26eff6917159ffa83))
* **client:** stop echoing task inputs in CLI and MCP replies ([#512](https://github.com/AksharP5/cohall/issues/512)) ([2d39a1e](https://github.com/AksharP5/cohall/commit/2d39a1ef71024d18a3a72f347264ace85cc76728))
* **cli:** print setup guides without loading the command runtime ([#466](https://github.com/AksharP5/cohall/issues/466)) ([f5955e4](https://github.com/AksharP5/cohall/commit/f5955e4da0b39cceff8781e985363d52dc711fd8))
* **device:** skip duplicate heartbeats after unchanged bot discovery ([#463](https://github.com/AksharP5/cohall/issues/463)) ([9322927](https://github.com/AksharP5/cohall/commit/932292710651c651a6e7dc8028858b41bb13ade7))
* **device:** skip unchanged bot rosters on regular heartbeats ([#504](https://github.com/AksharP5/cohall/issues/504)) ([eceec35](https://github.com/AksharP5/cohall/commit/eceec35f8bee59f176593cef462461002b62b40d))
* **discovery:** skip unused device details for versions and bot lookups ([#502](https://github.com/AksharP5/cohall/issues/502)) ([4bce1b7](https://github.com/AksharP5/cohall/commit/4bce1b77095f9f5f732f8d5f16e6627feba8a677))
* **doctor:** skip bot rosters when checking the fleet ([#513](https://github.com/AksharP5/cohall/issues/513)) ([207b270](https://github.com/AksharP5/cohall/commit/207b27057af388d5d183f73e0c59be566dfc8e19))
* **mcp:** spend less agent context on tool results ([#524](https://github.com/AksharP5/cohall/issues/524)) ([be099c9](https://github.com/AksharP5/cohall/commit/be099c914a7f40e4949c5f4a2078688ca3cfde5c))
* **relay:** avoid loading bot rosters for worker capability checks ([#519](https://github.com/AksharP5/cohall/issues/519)) ([c228d5a](https://github.com/AksharP5/cohall/commit/c228d5a673ea48f6d9a3bbf7cb08e16f1b708e8f))
* **relay:** avoid loading task inputs to validate questions and answers ([#521](https://github.com/AksharP5/cohall/issues/521)) ([30b32fb](https://github.com/AksharP5/cohall/commit/30b32fb3a64c1fa79d0be1597a70bdbc752a9026))
* **relay:** avoid loading task text to check device access ([#492](https://github.com/AksharP5/cohall/issues/492)) ([b5ec149](https://github.com/AksharP5/cohall/commit/b5ec149f05888c769150d27153ad7ab094fa2308))
* **relay:** check the target as part of each progress update ([#522](https://github.com/AksharP5/cohall/issues/522)) ([e8b190f](https://github.com/AksharP5/cohall/commit/e8b190ff3dc6d672d80d7ecd685de8cc0ca315ed))
* **relay:** cut usage query time by 77% at 100,000 tasks ([#493](https://github.com/AksharP5/cohall/issues/493)) ([b1c45cc](https://github.com/AksharP5/cohall/commit/b1c45cc5ea25a48b9ad6050be00366ef16a32d25))
* **relay:** keep prompts and context out of status polling ([#505](https://github.com/AksharP5/cohall/issues/505)) ([2e388cd](https://github.com/AksharP5/cohall/commit/2e388cdc5e04e467cd4ad4695746fbfef8deea10))
* **relay:** scan delegation prompts once across all devices ([#496](https://github.com/AksharP5/cohall/issues/496)) ([e38aa63](https://github.com/AksharP5/cohall/commit/e38aa630f7295e2fef6d34c082e5b9e8bf355a5a))
* **relay:** skip ancestor task bodies when routing child tasks ([#497](https://github.com/AksharP5/cohall/issues/497)) ([6f71acc](https://github.com/AksharP5/cohall/commit/6f71acc769663df29c67c35baa74858e1be44f0d))
* **relay:** skip history downloads when routing follow-ups ([#475](https://github.com/AksharP5/cohall/issues/475)) ([aaa3608](https://github.com/AksharP5/cohall/commit/aaa3608a44399fa195e282450fd6d4b2d0a215f3))
* **relay:** skip prompt and result text when reading task traces ([#509](https://github.com/AksharP5/cohall/issues/509)) ([3ad2918](https://github.com/AksharP5/cohall/commit/3ad2918d5b840cdfad9607dcb122912035726880))
* **relay:** skip queued prompts for busy workers ([#485](https://github.com/AksharP5/cohall/issues/485)) ([352679c](https://github.com/AksharP5/cohall/commit/352679ca4adfcecd442a587d602014ce9d8e6b94))
* **relay:** skip rereading the full device after every heartbeat ([#506](https://github.com/AksharP5/cohall/issues/506)) ([82dac5d](https://github.com/AksharP5/cohall/commit/82dac5d9f54e86a69c6b391125845fcc1d063429))
* **relay:** skip unrelated device lookups when routing tasks ([#451](https://github.com/AksharP5/cohall/issues/451)) ([8d21aaa](https://github.com/AksharP5/cohall/commit/8d21aaaae5bd627d16e7be0e626d0e3c49197a76))
* **relay:** stop checking task status on every progress note ([#518](https://github.com/AksharP5/cohall/issues/518)) ([80ec122](https://github.com/AksharP5/cohall/commit/80ec1228e4c59332470b5be73e9f023380e658ab))
* **relay:** stop heartbeats and progress notes from waiting on the disk ([#523](https://github.com/AksharP5/cohall/issues/523)) ([36e3c5b](https://github.com/AksharP5/cohall/commit/36e3c5b59cc4edd1c3ee5eff8c78ce0754945008))
* **relay:** stop reading thread history when the response is full ([#494](https://github.com/AksharP5/cohall/issues/494)) ([0913f3d](https://github.com/AksharP5/cohall/commit/0913f3df8135e406259f150960830ee8ab22482b))
* **relay:** trim history once per batch of expired tasks ([#481](https://github.com/AksharP5/cohall/issues/481)) ([b9fa010](https://github.com/AksharP5/cohall/commit/b9fa0103fe71c27a300e077e3bfc07353efa935e))
* **relay:** trim task traces with an indexed cutoff ([#476](https://github.com/AksharP5/cohall/issues/476)) ([b474082](https://github.com/AksharP5/cohall/commit/b4740829d992c83a5e8332bacbb8594e8c6388c1))
* **trace:** show progress as soon as the worker reports it ([#482](https://github.com/AksharP5/cohall/issues/482)) ([d1a159c](https://github.com/AksharP5/cohall/commit/d1a159c64e7864999d2a05fccd2c62ed3fc675c1))
* **trace:** skip unchanged snapshots while following a task ([#515](https://github.com/AksharP5/cohall/issues/515)) ([6848188](https://github.com/AksharP5/cohall/commit/684818882726ca2a6a1aaf0910b18ae1d84fb064))

## [0.13.0](https://github.com/AksharP5/cohall/compare/v0.12.24...v0.13.0) (2026-12-25)


### Features

* **grok:** give bot requests a deadline so one stuck request cannot block the rest ([#440](https://github.com/AksharP5/cohall/issues/440)) ([0837aae](https://github.com/AksharP5/cohall/commit/0837aae5de24ce31ac64ffe7560e4830c1923d30))

## [0.12.24](https://github.com/AksharP5/cohall/compare/v0.12.23...v0.12.24) (2026-12-25)


### Bug Fixes

* **client:** ride out a brief relay outage when sending a task ([#436](https://github.com/AksharP5/cohall/issues/436)) ([41883c7](https://github.com/AksharP5/cohall/commit/41883c7b0b03da66eb3257c5aa6f0b02aef387fe))
* **device:** reconnect within seconds of the computer waking up ([#439](https://github.com/AksharP5/cohall/issues/439)) ([ea09fd1](https://github.com/AksharP5/cohall/commit/ea09fd165a000754985e4aa012dbeec0a6ef5186))
* **grok:** keep bots reachable while their gateway or worker restarts ([#435](https://github.com/AksharP5/cohall/issues/435)) ([4f395df](https://github.com/AksharP5/cohall/commit/4f395df76006c92bef1c51c7fe2289dc0e725e14))
* **grok:** let cohall cancel free a bot that never answers ([#437](https://github.com/AksharP5/cohall/issues/437)) ([aafb470](https://github.com/AksharP5/cohall/commit/aafb470eb462e24283d3e705a2d6c35f24ab93fa))
* **grok:** say when the bot gateway file is not readable ([#438](https://github.com/AksharP5/cohall/issues/438)) ([0c25bca](https://github.com/AksharP5/cohall/commit/0c25bca8751fca91edee2fea5b90eef3df79e33e))
* **relay:** let a worker that lost its connection back in within seconds ([#434](https://github.com/AksharP5/cohall/issues/434)) ([8053d6f](https://github.com/AksharP5/cohall/commit/8053d6f7efd061b00161bc048ac1525a90207034))
* **service:** stop the old worker when Windows restarts the service ([#432](https://github.com/AksharP5/cohall/issues/432)) ([f6155dd](https://github.com/AksharP5/cohall/commit/f6155dd51dd2c555790bccac426ff41b5b08a9c2))

## [0.12.23](https://github.com/AksharP5/cohall/compare/v0.12.22...v0.12.23) (2026-12-25)


### Bug Fixes

* **client:** say how to replace a rejected owner token ([#426](https://github.com/AksharP5/cohall/issues/426)) ([d0c8c97](https://github.com/AksharP5/cohall/commit/d0c8c979a9b4297ef98ca9083268d2916c428b09))
* **client:** say why the relay refused or could not be reached ([#414](https://github.com/AksharP5/cohall/issues/414)) ([61413b7](https://github.com/AksharP5/cohall/commit/61413b7dc6f5c38515ce931d83c69e9e46215727))
* **cli:** explain how to clear a duplicate device name after pairing again ([#416](https://github.com/AksharP5/cohall/issues/416)) ([858d31d](https://github.com/AksharP5/cohall/commit/858d31dadd9f7e76d1f520c24cbe6244c101edb4))
* **cli:** make setup errors say what to do next ([#415](https://github.com/AksharP5/cohall/issues/415)) ([e89de6c](https://github.com/AksharP5/cohall/commit/e89de6c153fbaee97a0b6a55f8feccba39d5e8b4))
* **deps:** update bundled dependencies with known security problems ([#409](https://github.com/AksharP5/cohall/issues/409)) ([3d2a47b](https://github.com/AksharP5/cohall/commit/3d2a47b533808d944e2ba265a823f8080be81db1))
* **mcp:** accept calls that omit arguments for tools without inputs ([#413](https://github.com/AksharP5/cohall/issues/413)) ([fad2a16](https://github.com/AksharP5/cohall/commit/fad2a164d48cb62824cc6a4b4382268071c54568))
* **mcp:** say why an ID or file name is refused ([#424](https://github.com/AksharP5/cohall/issues/424)) ([6d24fdb](https://github.com/AksharP5/cohall/commit/6d24fdbe1034c472185aaeeaa36c6c33acbc78b0))
* **mcp:** show where relative file paths point and why a file name is refused ([#422](https://github.com/AksharP5/cohall/issues/422)) ([06b8010](https://github.com/AksharP5/cohall/commit/06b801028106140d7a21db40f788328f34a21e2a))
* **providers:** keep OpenCode's answer after it compacts a full context ([#411](https://github.com/AksharP5/cohall/issues/411)) ([b68f5da](https://github.com/AksharP5/cohall/commit/b68f5da6ffe336ec1997b8f5de5708f8d9511bed))
* **providers:** say how a provider exited when its output does not explain the failure ([#406](https://github.com/AksharP5/cohall/issues/406)) ([2f83bf4](https://github.com/AksharP5/cohall/commit/2f83bf49ffc41c30d4f56f02d1d7f8236abe9529))
* **relay:** restart within seconds when a connected laptop is asleep ([#419](https://github.com/AksharP5/cohall/issues/419)) ([3708bec](https://github.com/AksharP5/cohall/commit/3708bec34c8b8e508a50378cd68a0d41a1b5f7a3))
* **relay:** stop held task waits from leaking memory ([#418](https://github.com/AksharP5/cohall/issues/418)) ([7fbc6a4](https://github.com/AksharP5/cohall/commit/7fbc6a4a977fe1c50defe59e368fc06ad5245164))
* **relay:** stop showing a device as online after it left during a full disk ([#423](https://github.com/AksharP5/cohall/issues/423)) ([4a3fa9c](https://github.com/AksharP5/cohall/commit/4a3fa9c05290a4337cff4ce24cbd4545bbe099b6))
* **service:** keep fnm and Bun workers starting and upgrading ([#429](https://github.com/AksharP5/cohall/issues/429)) ([db3d0e0](https://github.com/AksharP5/cohall/commit/db3d0e016729e7883564a16f3f8bb7e6ecbde393))
* **tasks:** report the real status when a proxy cuts a wait short ([#425](https://github.com/AksharP5/cohall/issues/425)) ([5578b82](https://github.com/AksharP5/cohall/commit/5578b823d847652295794e381a5cdeadc22eb5d8))
* **tasks:** return a finished task even if the computer's clock was set back ([#420](https://github.com/AksharP5/cohall/issues/420)) ([c97777b](https://github.com/AksharP5/cohall/commit/c97777bbe21f74519fb2b0e29d8d299fed8e156e))
* **tasks:** say that the task continues when a wait times out ([#412](https://github.com/AksharP5/cohall/issues/412)) ([ac019dd](https://github.com/AksharP5/cohall/commit/ac019ddd13af8be95db67f97d1b821be08976116))
* **upgrade:** install a newer release when an old restart record was left behind ([#405](https://github.com/AksharP5/cohall/issues/405)) ([0cf890a](https://github.com/AksharP5/cohall/commit/0cf890a9a0684890cc03c42de642f551dba6f0f8))
* **upgrade:** keep Cohall installed when a download stalls or is interrupted ([#427](https://github.com/AksharP5/cohall/issues/427)) ([6dedacb](https://github.com/AksharP5/cohall/commit/6dedacbb3209df4dc71ac1a1e83e98e888c42fb0))
* **upgrade:** let workers upgrade with Node.js in /usr/local or /opt, nvm or Bun ([#428](https://github.com/AksharP5/cohall/issues/428)) ([c075fa1](https://github.com/AksharP5/cohall/commit/c075fa16a7aa5970287da1904117207950327ab4))
* **upgrade:** say when an upgraded worker is still running its old version ([#408](https://github.com/AksharP5/cohall/issues/408)) ([fb9981c](https://github.com/AksharP5/cohall/commit/fb9981c2a7d9b553837a0f77cf53d816e7fd59f1))
* **upgrade:** stop recording a successful worker restart as a failed upgrade ([#431](https://github.com/AksharP5/cohall/issues/431)) ([9bd29e5](https://github.com/AksharP5/cohall/commit/9bd29e598ecda0b8c46c940f09056bac515e2ed1))
* **upgrade:** stop saying a replaced upgrade never started ([#421](https://github.com/AksharP5/cohall/issues/421)) ([34bf9f5](https://github.com/AksharP5/cohall/commit/34bf9f5c661607b27c59d305a2c7fb5613e61a8c))
* **upgrade:** stop waiting upgrade requests from downgrading a device or blocking the fleet ([#404](https://github.com/AksharP5/cohall/issues/404)) ([4ad13a0](https://github.com/AksharP5/cohall/commit/4ad13a0c7073e9ad12aaa7bc80e00fe002a1a3a7))
* **upgrade:** upgrade a worker beside a separately installed relay ([#430](https://github.com/AksharP5/cohall/issues/430)) ([38ebbf6](https://github.com/AksharP5/cohall/commit/38ebbf6f7439c292a92334108b9088827e46a146))

## [0.12.22](https://github.com/AksharP5/cohall/compare/v0.12.21...v0.12.22) (2026-12-25)


### Bug Fixes

* **bots:** accept bot and device names that contain a slash ([#395](https://github.com/AksharP5/cohall/issues/395)) ([872c2f2](https://github.com/AksharP5/cohall/commit/872c2f21a52a66546bac9ab60cea761151c68f06))
* **config:** read a private configuration on a read-only filesystem ([#388](https://github.com/AksharP5/cohall/issues/388)) ([13377f9](https://github.com/AksharP5/cohall/commit/13377f9567153b057da66a2134cf886c373e695a))
* **device:** keep a task's answer when its temporary files cannot be removed ([#394](https://github.com/AksharP5/cohall/issues/394)) ([3373e45](https://github.com/AksharP5/cohall/commit/3373e45bae2eaaf4fa55f67f7d86bfcc27991826))
* **device:** run settled work again when a restored relay reassigns it ([#392](https://github.com/AksharP5/cohall/issues/392)) ([dd911ae](https://github.com/AksharP5/cohall/commit/dd911ae2fa58f487908aac3192ce0141a818f107))
* **providers:** keep OpenCode's answer when its last step has no text ([#393](https://github.com/AksharP5/cohall/issues/393)) ([85418f2](https://github.com/AksharP5/cohall/commit/85418f204ea897cb009cbf7ead192b0c43bd249b))
* **relay:** explain blocked requests instead of showing only the HTTP status ([#397](https://github.com/AksharP5/cohall/issues/397)) ([9eddf75](https://github.com/AksharP5/cohall/commit/9eddf75405e20eac7438a1de7ced5c8757e5dc78))
* **relay:** keep running work intact when a second relay starts ([#396](https://github.com/AksharP5/cohall/issues/396)) ([0af9e0d](https://github.com/AksharP5/cohall/commit/0af9e0d8c5424b68eefb98e679c9bb9db3afef65))
* **service:** keep Linux workers running after a Node.js snap update ([#390](https://github.com/AksharP5/cohall/issues/390)) ([8b5b971](https://github.com/AksharP5/cohall/commit/8b5b97139586c9e7fe329846c72c4e20e94a343f))
* **service:** start Windows workers from paths with typographic apostrophes ([#391](https://github.com/AksharP5/cohall/issues/391)) ([0e697a4](https://github.com/AksharP5/cohall/commit/0e697a44082051c88920181ae11993b1171c489a))
* **upgrade:** support npm from the Node.js snap ([#389](https://github.com/AksharP5/cohall/issues/389)) ([92f0d6f](https://github.com/AksharP5/cohall/commit/92f0d6ffb07fb216f5c0e3f4605d847cf327e036))


### Performance Improvements

* **bots:** return a bot's answer up to a second sooner ([#401](https://github.com/AksharP5/cohall/issues/401)) ([36b2adb](https://github.com/AksharP5/cohall/commit/36b2adbe23be215d74a4592c3abcb8ae1dfb7265))
* **cli:** start commands up to twice as fast and install a single package ([#398](https://github.com/AksharP5/cohall/issues/398)) ([aa21df9](https://github.com/AksharP5/cohall/commit/aa21df94d6592771bd4306e9e3d1ab44868c8c9b))
* **device:** reconnect workers within half a second of a relay restart ([#399](https://github.com/AksharP5/cohall/issues/399)) ([494a8f6](https://github.com/AksharP5/cohall/commit/494a8f6703d94717c20bccb4ddd3b05d7b5e6d57))
* **relay:** cancel tasks and report usage without scanning every task ([#400](https://github.com/AksharP5/cohall/issues/400)) ([c9206e0](https://github.com/AksharP5/cohall/commit/c9206e00d06cc247a9702dd240cc4ecae61b94ed))
* **tasks:** return a finished task to its caller within 100 ms ([#402](https://github.com/AksharP5/cohall/issues/402)) ([7c411f4](https://github.com/AksharP5/cohall/commit/7c411f4db2bc5cf5458fcdf8fc4174ad71577e40))

## [0.12.21](https://github.com/AksharP5/cohall/compare/v0.12.20...v0.12.21) (2026-12-04)


### Bug Fixes

* harden relay dispatch, provider cancellation, service probes, and CLI bundling ([#385](https://github.com/AksharP5/cohall/issues/385)) ([cbd4b8e](https://github.com/AksharP5/cohall/commit/cbd4b8e3261ed95f2f29979718b8dd65a7f40831))

## [0.12.20](https://github.com/AksharP5/cohall/compare/v0.12.19...v0.12.20) (2026-12-01)


### Bug Fixes

* **cli:** check the credentials and workspaces Cohall actually uses ([#382](https://github.com/AksharP5/cohall/issues/382)) ([ad53dc6](https://github.com/AksharP5/cohall/commit/ad53dc67e046adf42c4cb6141277e35c15baec71))
* **client:** report redirects at the configured relay address ([#380](https://github.com/AksharP5/cohall/issues/380)) ([5bf5245](https://github.com/AksharP5/cohall/commit/5bf5245b05efac549e161fa7333acba9663a33e8))
* **cli:** report when interactive setup runs out of input ([#383](https://github.com/AksharP5/cohall/issues/383)) ([8b22f07](https://github.com/AksharP5/cohall/commit/8b22f074076ba085752fa3d6e94967e0a9f05da5))
* **providers:** revalidate workspaces before OpenCode session lookup ([#379](https://github.com/AksharP5/cohall/issues/379)) ([9bbbe89](https://github.com/AksharP5/cohall/commit/9bbbe89c66a002ae9aa7673239c0d33daa8a3b76))
* **relay:** discard authentication for closed sockets ([#378](https://github.com/AksharP5/cohall/issues/378)) ([8278681](https://github.com/AksharP5/cohall/commit/82786814d870a7a6f45850103ec2269f3ccb9fe6))
* **relay:** keep one owner token across concurrent starts ([#377](https://github.com/AksharP5/cohall/issues/377)) ([a60a515](https://github.com/AksharP5/cohall/commit/a60a5153a509f0d9d593aacef56229d4a170611e))
* **tasks:** dispatch the original task after a submission retry ([#381](https://github.com/AksharP5/cohall/issues/381)) ([9227e37](https://github.com/AksharP5/cohall/commit/9227e376dcaaa549ddd18f8334a6033f80e36eed))

## [0.12.19](https://github.com/AksharP5/cohall/compare/v0.12.18...v0.12.19) (2026-11-30)


### Bug Fixes

* **cli:** preserve local config and command input ([#373](https://github.com/AksharP5/cohall/issues/373)) ([469cc0a](https://github.com/AksharP5/cohall/commit/469cc0ac5073586b29f7adc67e0ffdc4a0c7951b))
* **protocol:** reject corrupt relay responses and attachments ([#372](https://github.com/AksharP5/cohall/issues/372)) ([027848f](https://github.com/AksharP5/cohall/commit/027848fb65a37e6a7b32368fd06f7aaa26c9b378))
* **providers:** preserve answers and report failed turns ([#374](https://github.com/AksharP5/cohall/issues/374)) ([5f90a7f](https://github.com/AksharP5/cohall/commit/5f90a7fa3fc8268c6470332ee32e632f7c4bdd10))
* **relay:** keep task dispatch and settlement in sync ([#371](https://github.com/AksharP5/cohall/issues/371)) ([7639342](https://github.com/AksharP5/cohall/commit/7639342739af96c634ca9b090c21e15cbaca28c1))
* **tasks:** prevent duplicate provider runs and preserve task state across retries ([#376](https://github.com/AksharP5/cohall/issues/376)) ([2653fa0](https://github.com/AksharP5/cohall/commit/2653fa05166f71ef56d77a15f198e718d01c2684))

## [0.12.18](https://github.com/AksharP5/cohall/compare/v0.12.17...v0.12.18) (2026-11-27)


### Bug Fixes

* **bots:** fail a Bot task at once when Grok Bot refuses its prompt ([#364](https://github.com/AksharP5/cohall/issues/364)) ([d3faa00](https://github.com/AksharP5/cohall/commit/d3faa0070b633819ade376959a5c62017ab1d49b))
* **bots:** let a Bot repeat its delivered reply without a false failure ([#367](https://github.com/AksharP5/cohall/issues/367)) ([c3b4382](https://github.com/AksharP5/cohall/commit/c3b4382d2fe169383f4e7770864985441dcda195))
* **cli:** let the relay owner answer and cancel tasks from the relay host ([#362](https://github.com/AksharP5/cohall/issues/362)) ([91a843c](https://github.com/AksharP5/cohall/commit/91a843c66c3271b471da21979b0ea1dae231221c))
* **cli:** make doctor report a worker that cannot run tasks ([#360](https://github.com/AksharP5/cohall/issues/360)) ([7b16db2](https://github.com/AksharP5/cohall/commit/7b16db26762674fcb93affe378fc6c0bf5b436ba))
* **relay:** show invalid-request errors without the SchemaError wrapper ([#369](https://github.com/AksharP5/cohall/issues/369)) ([baab482](https://github.com/AksharP5/cohall/commit/baab482e5f5d9ea157935934a221b043f8b393ee))

## [0.12.17](https://github.com/AksharP5/cohall/compare/v0.12.16...v0.12.17) (2026-11-27)


### Bug Fixes

* **bots:** say when a Grok Bot gateway is unavailable instead of listing no bots ([#356](https://github.com/AksharP5/cohall/issues/356)) ([e1fd17a](https://github.com/AksharP5/cohall/commit/e1fd17a2bcafbbc1db84d8ed664812c1978a76d5))
* **cli:** clear the inbox entry of a result that wait returns ([#351](https://github.com/AksharP5/cohall/issues/351)) ([6b7e183](https://github.com/AksharP5/cohall/commit/6b7e183e43bcad98d4931f441b14613457f7e051))
* **cli:** say the relay is unreachable when a wait times out during an outage ([#353](https://github.com/AksharP5/cohall/issues/353)) ([0de7a2e](https://github.com/AksharP5/cohall/commit/0de7a2ee04d086c4ad843fdf0165149ada4a72a5))
* **device:** keep tasks with attachments alive when the relay restarts at dispatch ([#358](https://github.com/AksharP5/cohall/issues/358)) ([c0d9c7a](https://github.com/AksharP5/cohall/commit/c0d9c7ab08602610f3e86cc522772da46f93b5e6))
* **mcp:** keep thread context small enough for agent hosts to read inline ([#355](https://github.com/AksharP5/cohall/issues/355)) ([25971a8](https://github.com/AksharP5/cohall/commit/25971a8709c43f29ae7a3f8b261f9f884b019bd2))
* **relay:** let the owner forget a lost Grok Bot host with an unfinished request ([#347](https://github.com/AksharP5/cohall/issues/347)) ([fcb1e81](https://github.com/AksharP5/cohall/commit/fcb1e815956334a1b995d3461b1dfd711036cdcd))

## [0.12.16](https://github.com/AksharP5/cohall/compare/v0.12.15...v0.12.16) (2026-11-27)


### Bug Fixes

* **cli:** accept positional prompts that begin with a dash ([#334](https://github.com/AksharP5/cohall/issues/334)) ([4eabba2](https://github.com/AksharP5/cohall/commit/4eabba2110212713b8d822f1339b67e5dd62ec76))
* **cli:** clear the saved model and Grok gateway with empty values ([#326](https://github.com/AksharP5/cohall/issues/326)) ([a800203](https://github.com/AksharP5/cohall/commit/a800203e60f8bfde0e21e7998e6e90cceadadd89))
* **cli:** show prompt, context, and answer input options in help ([#332](https://github.com/AksharP5/cohall/issues/332)) ([33b84ba](https://github.com/AksharP5/cohall/commit/33b84bacb40dd7a7c0328fc90bf6f489d62035bf))
* **device:** keep a task's answer when its output files cannot be returned ([#343](https://github.com/AksharP5/cohall/issues/343)) ([08cdb63](https://github.com/AksharP5/cohall/commit/08cdb63a2292c07c6074a0751fc5d0205209a744))
* **device:** reject relative task workspaces ([#324](https://github.com/AksharP5/cohall/issues/324)) ([99b6808](https://github.com/AksharP5/cohall/commit/99b68087364eda44b6d26d87da83bf1bffcc28c9))
* **providers:** keep Claude Code results when it lists large denied writes ([#320](https://github.com/AksharP5/cohall/issues/320)) ([b5522b4](https://github.com/AksharP5/cohall/commit/b5522b4b24e0befb92259329c85a357c474d1fa2))
* **providers:** show Claude Code's own explanation when a task fails ([#322](https://github.com/AksharP5/cohall/issues/322)) ([912083e](https://github.com/AksharP5/cohall/commit/912083ea869bfe4cf3f00de70f9657168e6966c6))
* **relay:** explain why an unfinished task cannot be acknowledged ([#341](https://github.com/AksharP5/cohall/issues/341)) ([da7e412](https://github.com/AksharP5/cohall/commit/da7e412a974c7b666c90a407a72cd4e380770247))
* **relay:** fail deadline tasks the worker stops a moment early ([#330](https://github.com/AksharP5/cohall/issues/330)) ([605cd77](https://github.com/AksharP5/cohall/commit/605cd77ef034c4428c915c87216d1fec5b128217))
* **relay:** let the owner forget a lost worker with cancelled work ([#337](https://github.com/AksharP5/cohall/issues/337)) ([6178504](https://github.com/AksharP5/cohall/commit/617850456aca902315901c80c260156342cd9059))
* **relay:** route provider-specific follow-ups to that provider's thread device ([#328](https://github.com/AksharP5/cohall/issues/328)) ([85e7670](https://github.com/AksharP5/cohall/commit/85e76707efaa69e225260c6dff2021d83838ba59))
* **upgrade:** install newer releases after a failed service restart ([#318](https://github.com/AksharP5/cohall/issues/318)) ([4e09db3](https://github.com/AksharP5/cohall/commit/4e09db343b5da9a7acd5649d4b2d9f7a6a047374))

## [0.12.15](https://github.com/AksharP5/cohall/compare/v0.12.14...v0.12.15) (2026-11-23)


### Bug Fixes

* **cli:** reject repeated task workspace flags ([#314](https://github.com/AksharP5/cohall/issues/314)) ([25d9ee0](https://github.com/AksharP5/cohall/commit/25d9ee0ccc64ad85dc20acd1fe73f3440464299c))
* **providers:** keep recovered results within the byte limit ([#315](https://github.com/AksharP5/cohall/issues/315)) ([6a5dad0](https://github.com/AksharP5/cohall/commit/6a5dad036e0a71aef6a923f97666a980a392f0fd))
* **relay:** settle undispatched clarification turns offline ([#313](https://github.com/AksharP5/cohall/issues/313)) ([9cc59d8](https://github.com/AksharP5/cohall/commit/9cc59d880426ed9286c007c0ccaa0a98fcccf0d7))

## [0.12.14](https://github.com/AksharP5/cohall/compare/v0.12.13...v0.12.14) (2026-11-10)


### Bug Fixes

* **cli:** show client-only, name, and token-file setup options in help ([#306](https://github.com/AksharP5/cohall/issues/306)) ([b8e43f4](https://github.com/AksharP5/cohall/commit/b8e43f42db648ce50e3d90fbee1fb11f95d3ed2c))
* **relay:** keep thread follow-ups on the thread's provider ([#309](https://github.com/AksharP5/cohall/issues/309)) ([31d9229](https://github.com/AksharP5/cohall/commit/31d922967af51d85e71aa7c7bad2997a331b8910))
* **relay:** spread back-to-back untargeted tasks across idle devices ([#304](https://github.com/AksharP5/cohall/issues/304)) ([cca2289](https://github.com/AksharP5/cohall/commit/cca2289003197c6ca650778b145274dd7a6911cf))
* **setup:** require a workspace when setting up a device without a terminal ([#302](https://github.com/AksharP5/cohall/issues/302)) ([2af7fef](https://github.com/AksharP5/cohall/commit/2af7fefd62d7d906aa50e27730618c55472291d3))

## [0.12.13](https://github.com/AksharP5/cohall/compare/v0.12.12...v0.12.13) (2026-11-10)


### Bug Fixes

* **cli:** keep following traces through relay restarts ([#279](https://github.com/AksharP5/cohall/issues/279)) ([2c2b48c](https://github.com/AksharP5/cohall/commit/2c2b48c36aab293101c8750388c04488e4d8e644))
* **device:** stop overdue work promptly after the device wakes from sleep ([#286](https://github.com/AksharP5/cohall/issues/286)) ([018a506](https://github.com/AksharP5/cohall/commit/018a506a222981c0b7ca4ea1a09819b6f57726b2))
* **mcp:** keep OpenCode waiting for delegated work past 60 seconds ([#296](https://github.com/AksharP5/cohall/issues/296)) ([e014f31](https://github.com/AksharP5/cohall/commit/e014f31f4290b5008a7f1fad1a030bd5f5847741))
* **mcp:** let Codex wait for delegated work past 5 minutes ([#298](https://github.com/AksharP5/cohall/issues/298)) ([c6dfc72](https://github.com/AksharP5/cohall/commit/c6dfc72236e31107254ae0ad93d12157ccbb9caf))
* **providers:** keep thread follow-ups working after the provider loses its session ([#292](https://github.com/AksharP5/cohall/issues/292)) ([2f78cc4](https://github.com/AksharP5/cohall/commit/2f78cc485c798d89b690713bb8e422b02b573b64))
* **providers:** run OpenCode in the task workspace when the worker was started from a terminal ([#294](https://github.com/AksharP5/cohall/issues/294)) ([b0f1655](https://github.com/AksharP5/cohall/commit/b0f1655e41cef99355ee49a3024f4d4e3c028e7d))
* **providers:** stop OpenCode follow-ups from hanging when the workspace changes ([#300](https://github.com/AksharP5/cohall/issues/300)) ([e725951](https://github.com/AksharP5/cohall/commit/e725951a009fbd4b07f61f9febef310f02eecb30))
* **relay:** keep delegated child tasks within their parent's deadline ([#277](https://github.com/AksharP5/cohall/issues/277)) ([8f14865](https://github.com/AksharP5/cohall/commit/8f14865195eedae69f46d9052f6e1829c44f44be))
* **relay:** keep relay backups to the three documented files ([#281](https://github.com/AksharP5/cohall/issues/281)) ([b4396a1](https://github.com/AksharP5/cohall/commit/b4396a1e059423a96bc26383583706283ef82149))
* **relay:** reject untargeted follow-ups while the thread's device is offline ([#290](https://github.com/AksharP5/cohall/issues/290)) ([79a3514](https://github.com/AksharP5/cohall/commit/79a35143bffe16b2a12e43f3269c84e6b43c4377))
* **relay:** route untargeted work to idle devices before busy ones ([#283](https://github.com/AksharP5/cohall/issues/283)) ([422799d](https://github.com/AksharP5/cohall/commit/422799dd7d52c08118f6449f7f75d3b3e361c04b))
* **relay:** stop delegated child tasks when their parent is cancelled ([#288](https://github.com/AksharP5/cohall/issues/288)) ([06a3b1a](https://github.com/AksharP5/cohall/commit/06a3b1af07a9499ec2bb842f929bb32183a629fc))

## [0.12.12](https://github.com/AksharP5/cohall/compare/v0.12.11...v0.12.12) (2026-11-10)


### Bug Fixes

* **client:** show why the relay could not be reached ([#269](https://github.com/AksharP5/cohall/issues/269)) ([9fec7e3](https://github.com/AksharP5/cohall/commit/9fec7e35e18b2720ed28002d8920741b2c8aaa62))
* **device:** log why the relay rejects the worker connection ([#267](https://github.com/AksharP5/cohall/issues/267)) ([5b9f224](https://github.com/AksharP5/cohall/commit/5b9f2249d95bb640958cc95d51cbd261706788dc))
* **mcp:** let Codex pass delegated task IDs to Cohall MCP ([#271](https://github.com/AksharP5/cohall/issues/271)) ([cf1d77a](https://github.com/AksharP5/cohall/commit/cf1d77a82722fe60ceb37534ab5566e49a397414))
* **providers:** read Claude Code results when verbose output is on ([#275](https://github.com/AksharP5/cohall/issues/275)) ([7b5092b](https://github.com/AksharP5/cohall/commit/7b5092b44037c50fdd8fd2e9b02191acfca7841f))
* **providers:** stop OpenCode shell commands when a task is cancelled ([#273](https://github.com/AksharP5/cohall/issues/273)) ([0b915c1](https://github.com/AksharP5/cohall/commit/0b915c1a10dd1696d6f85c2a1907e5c5699f92b4))
* **relay:** keep untargeted thread follow-ups on the thread's device ([#262](https://github.com/AksharP5/cohall/issues/262)) ([0a86ec3](https://github.com/AksharP5/cohall/commit/0a86ec3b5602536b2f2e9c5822f52ada09627f6c))
* **setup:** keep the worker credential when repairing client access ([#265](https://github.com/AksharP5/cohall/issues/265)) ([8673caf](https://github.com/AksharP5/cohall/commit/8673caf2df9efcb4ace3df3eba4ed75d2e5d04a6))

## [0.12.11](https://github.com/AksharP5/cohall/compare/v0.12.10...v0.12.11) (2026-11-10)


### Bug Fixes

* **cli:** accept Markdown lists and other dash-led option values ([#253](https://github.com/AksharP5/cohall/issues/253)) ([0299b48](https://github.com/AksharP5/cohall/commit/0299b483fbb3cdd54e601edf1188aa838ed2c561))
* **providers:** let Claude Code and OpenCode read and return task files ([#249](https://github.com/AksharP5/cohall/issues/249)) ([b41a8bc](https://github.com/AksharP5/cohall/commit/b41a8bc0029957d3fc7ad2f217e0b27d37a8eee9))
* **relay:** explain which devices block all-device upgrades ([#257](https://github.com/AksharP5/cohall/issues/257)) ([76c864f](https://github.com/AksharP5/cohall/commit/76c864f27df5ff378e83a0077180ae6b6808b702))
* **tasks:** keep waiting for results through relay restarts ([#255](https://github.com/AksharP5/cohall/issues/255)) ([02bafb2](https://github.com/AksharP5/cohall/commit/02bafb2d809befd59fe1651ad9d75027e7ba17c9))
* **upgrade:** restart Linux workers once during all-device upgrades ([#251](https://github.com/AksharP5/cohall/issues/251)) ([469636d](https://github.com/AksharP5/cohall/commit/469636dd419a1b3d958fe6218974d946998e1217))

## [0.12.10](https://github.com/AksharP5/cohall/compare/v0.12.9...v0.12.10) (2026-11-09)


### Bug Fixes

* **device:** wait for the Grok gateway after VM freezes ([#246](https://github.com/AksharP5/cohall/issues/246)) ([b4686d5](https://github.com/AksharP5/cohall/commit/b4686d575336cccb5baf4a7d9082615d8ea93945))

## [0.12.9](https://github.com/AksharP5/cohall/compare/v0.12.8...v0.12.9) (2026-11-07)


### Bug Fixes

* **device:** recover Grok Bot tasks after VM resume ([#244](https://github.com/AksharP5/cohall/issues/244)) ([5f6e749](https://github.com/AksharP5/cohall/commit/5f6e74999150e52b2ef0d69b6f74066bf5c29588))

## [0.12.8](https://github.com/AksharP5/cohall/compare/v0.12.7...v0.12.8) (2026-11-04)


### Bug Fixes

* **auth:** keep active devices paired automatically ([#242](https://github.com/AksharP5/cohall/issues/242)) ([9811828](https://github.com/AksharP5/cohall/commit/98118285728a05cb6bac8bca5e97ec99631f20ce))

## [0.12.7](https://github.com/AksharP5/cohall/compare/v0.12.6...v0.12.7) (2026-10-25)


### Bug Fixes

* **client:** recover device watch after interrupted responses ([#228](https://github.com/AksharP5/cohall/issues/228)) ([b6cf546](https://github.com/AksharP5/cohall/commit/b6cf5464633596fa202e086b383796c4505343a3))
* **device:** stop stalled gateway discovery during shutdown ([#233](https://github.com/AksharP5/cohall/issues/233)) ([c2b3edb](https://github.com/AksharP5/cohall/commit/c2b3edbfce6408e420762edd92f876e55741481a))
* **mcp:** stop polling when the host disconnects ([#235](https://github.com/AksharP5/cohall/issues/235)) ([d0fe22a](https://github.com/AksharP5/cohall/commit/d0fe22a7a6071c9a09e8f1863bf62c04a0898e63))
* **providers:** preserve relative config across workspaces ([#213](https://github.com/AksharP5/cohall/issues/213)) ([5119b62](https://github.com/AksharP5/cohall/commit/5119b62cb1efc31a77a19518c1d3790576b98532))
* **relay:** recover queued work after storage errors ([#224](https://github.com/AksharP5/cohall/issues/224)) ([582640b](https://github.com/AksharP5/cohall/commit/582640bac703ab9b321dfa8c168324e55de6e255))
* **service:** keep Windows workers available on battery ([#226](https://github.com/AksharP5/cohall/issues/226)) ([6c7ae16](https://github.com/AksharP5/cohall/commit/6c7ae16ec75f81d75a7afeb33a976fe5e28000b7))
* **service:** preserve working definitions after failed writes ([#222](https://github.com/AksharP5/cohall/issues/222)) ([ff83d57](https://github.com/AksharP5/cohall/commit/ff83d5799cdebb12ee82f5cfea18a5ac107b34c4))
* **upgrade:** keep pnpm lookups out of project settings ([#230](https://github.com/AksharP5/cohall/issues/230)) ([4c1b048](https://github.com/AksharP5/cohall/commit/4c1b048fa545f6bc9620ab8ef0de1013690a46bf))
* **upgrade:** restore latest upgrades with npm 12 ([#214](https://github.com/AksharP5/cohall/issues/214)) ([6378625](https://github.com/AksharP5/cohall/commit/6378625473d9cf8845f58e9feba83ebf00358612))


### Performance Improvements

* **cli:** cut configuration startup by 26% ([#237](https://github.com/AksharP5/cohall/issues/237)) ([42d37eb](https://github.com/AksharP5/cohall/commit/42d37eb3d4b833b5fa7e0e23daee920a5107e785))
* **cli:** cut help and version startup by 94% ([#220](https://github.com/AksharP5/cohall/issues/220)) ([5b0a4ab](https://github.com/AksharP5/cohall/commit/5b0a4ab2e5e9c81f60f906e45475f0d4e2a8ba8b))
* **device:** skip inventory downloads for direct targets ([#239](https://github.com/AksharP5/cohall/issues/239)) ([832a357](https://github.com/AksharP5/cohall/commit/832a357d3949ba0d0dfd82b09cf3454d467f40b6))
* **relay:** cut completion persistence time by 88% ([#218](https://github.com/AksharP5/cohall/issues/218)) ([d5dea7d](https://github.com/AksharP5/cohall/commit/d5dea7d8cf9b80613286ac7ff24aa78af7b5d118))
* **relay:** cut inbox latency by 91% with 10k retained tasks ([#241](https://github.com/AksharP5/cohall/issues/241)) ([7fddc9a](https://github.com/AksharP5/cohall/commit/7fddc9a5e09c2390e929e7d17e35b9fc332c0eaa))

## [0.12.6](https://github.com/AksharP5/cohall/compare/v0.12.5...v0.12.6) (2026-10-17)


### Bug Fixes

* **upgrade:** support Homebrew managers with custom global prefixes ([#209](https://github.com/AksharP5/cohall/issues/209)) ([e826403](https://github.com/AksharP5/cohall/commit/e826403db21a9345a804b1929dea6769e648a2a3))

## [0.12.5](https://github.com/AksharP5/cohall/compare/v0.12.4...v0.12.5) (2026-10-17)


### Bug Fixes

* **auth:** keep owner tokens working with devices and backups ([#207](https://github.com/AksharP5/cohall/issues/207)) ([90d8e14](https://github.com/AksharP5/cohall/commit/90d8e142b4adcebfc7108a90f0500048e14c136b))

## [0.12.4](https://github.com/AksharP5/cohall/compare/v0.12.3...v0.12.4) (2026-10-17)


### Bug Fixes

* **relay:** route work using target workspace path rules ([#205](https://github.com/AksharP5/cohall/issues/205)) ([1c5b991](https://github.com/AksharP5/cohall/commit/1c5b991558e0354da07f476df872fae9538d0508))

## [0.12.3](https://github.com/AksharP5/cohall/compare/v0.12.2...v0.12.3) (2026-10-15)


### Bug Fixes

* **providers:** preserve errors when prompt delivery fails ([#203](https://github.com/AksharP5/cohall/issues/203)) ([a56272a](https://github.com/AksharP5/cohall/commit/a56272a8103923ad2099efe3e93775981c675a16))
* **service:** keep custom pnpm providers available ([#201](https://github.com/AksharP5/cohall/issues/201)) ([b9914a1](https://github.com/AksharP5/cohall/commit/b9914a1152df950c91848694dc712d7b61e39a53))
* **tasks:** resolve Bot names with retry request IDs ([#204](https://github.com/AksharP5/cohall/issues/204)) ([f481a45](https://github.com/AksharP5/cohall/commit/f481a4519ee65a8be338ae7e2d04b165ed7df31d))

## [0.12.2](https://github.com/AksharP5/cohall/compare/v0.12.1...v0.12.2) (2026-10-15)


### Bug Fixes

* **providers:** show why a Codex turn failed ([#198](https://github.com/AksharP5/cohall/issues/198)) ([14b4df2](https://github.com/AksharP5/cohall/commit/14b4df241d3e091dba5924bbfff5d896739caf01))
* **relay:** reject updates from closing connections ([#199](https://github.com/AksharP5/cohall/issues/199)) ([110645c](https://github.com/AksharP5/cohall/commit/110645cbad2e271fa6764f868ef6abe0885442c2))

## [0.12.1](https://github.com/AksharP5/cohall/compare/v0.12.0...v0.12.1) (2026-10-13)


### Bug Fixes

* **providers:** preserve the real error when a command fails ([#194](https://github.com/AksharP5/cohall/issues/194)) ([a58c44e](https://github.com/AksharP5/cohall/commit/a58c44e5a5f4185f75201242fb1f11732e4151bb))
* **tasks:** keep simultaneous follow-ups in submission order ([#195](https://github.com/AksharP5/cohall/issues/195)) ([5f6c487](https://github.com/AksharP5/cohall/commit/5f6c4875fa598ee3e8b2e632e84dab11d5387015))
* **upgrade:** resolve runnable commands and preserve root prefixes ([#196](https://github.com/AksharP5/cohall/issues/196)) ([cefbe66](https://github.com/AksharP5/cohall/commit/cefbe66b885fccdd86441ec57f4e1dc82112437a))

## [0.12.0](https://github.com/AksharP5/cohall/compare/v0.11.3...v0.12.0) (2026-10-08)


### Features

* **cli:** show device work and availability live ([#193](https://github.com/AksharP5/cohall/issues/193)) ([b2f8fb6](https://github.com/AksharP5/cohall/commit/b2f8fb649e75092b3bd196466240fa968bf26c84))
* **device:** describe specialties for easier target selection ([#191](https://github.com/AksharP5/cohall/issues/191)) ([2ba74b9](https://github.com/AksharP5/cohall/commit/2ba74b972a6896f014829456013243c6088890ef))

## [0.11.3](https://github.com/AksharP5/cohall/compare/v0.11.2...v0.11.3) (2026-10-08)


### Bug Fixes

* **cli:** preserve new settings during relay verification ([#185](https://github.com/AksharP5/cohall/issues/185)) ([e0445e4](https://github.com/AksharP5/cohall/commit/e0445e4d19bfddcabd9f10a73466da948713c4b0))
* **device:** recheck workspace authorization before provider startup ([#187](https://github.com/AksharP5/cohall/issues/187)) ([67d124d](https://github.com/AksharP5/cohall/commit/67d124df176c12001b2a48a5677e28fc86263412))
* **grok:** reject non-file gateway discovery without blocking ([#183](https://github.com/AksharP5/cohall/issues/183)) ([41dc4aa](https://github.com/AksharP5/cohall/commit/41dc4aa59518fcf14f95499aa0a37c305fff7596))
* **providers:** preserve helper commands when changing workspaces ([#188](https://github.com/AksharP5/cohall/issues/188)) ([6cde0b9](https://github.com/AksharP5/cohall/commit/6cde0b95d51f3f5a09e773019ea2a3f5ce3d47a7))
* **relay:** preserve active turns through reconnects ([#189](https://github.com/AksharP5/cohall/issues/189)) ([e399483](https://github.com/AksharP5/cohall/commit/e399483ec5297295a8e682967db1905fc3ce4f1e))
* **setup:** reject device names the relay cannot register ([#184](https://github.com/AksharP5/cohall/issues/184)) ([21bc5b4](https://github.com/AksharP5/cohall/commit/21bc5b48b68612cf3e9cba5dc167447e1360b9ab))
* **upgrade:** check installed version before recovering restarts ([#186](https://github.com/AksharP5/cohall/issues/186)) ([2bb1cc9](https://github.com/AksharP5/cohall/commit/2bb1cc9e79a9e38665499673b0b8d7c9baa3c523))

## [0.11.2](https://github.com/AksharP5/cohall/compare/v0.11.1...v0.11.2) (2026-10-05)


### Bug Fixes

* **mcp:** keep recording after temporary storage errors ([#181](https://github.com/AksharP5/cohall/issues/181)) ([49d4229](https://github.com/AksharP5/cohall/commit/49d422906c9bfb0ef9b6dc3b100c4dfa0d7dea20))
* **providers:** resolve runnable executables before changing workspaces ([#179](https://github.com/AksharP5/cohall/issues/179)) ([b62e806](https://github.com/AksharP5/cohall/commit/b62e8064868026c0958a9069e84cbf01d0f33131))
* **service:** find providers under custom npm prefixes ([#178](https://github.com/AksharP5/cohall/issues/178)) ([fc71fe9](https://github.com/AksharP5/cohall/commit/fc71fe97bfbb2dd9ada54a01549d4f97a87f632b))
* **setup:** allow client joins with removed worker directories ([#176](https://github.com/AksharP5/cohall/issues/176)) ([c76e142](https://github.com/AksharP5/cohall/commit/c76e142a7e67755c5644043a229a1adc7ae3fbd1))
* **setup:** fail fast on bad providers and missing join workspaces ([#174](https://github.com/AksharP5/cohall/issues/174)) ([30e870a](https://github.com/AksharP5/cohall/commit/30e870afa8a90f1f94917d75545dd1bae291cd29))
* **upgrade:** check latest releases with pending manual restarts ([#177](https://github.com/AksharP5/cohall/issues/177)) ([b7d98b0](https://github.com/AksharP5/cohall/commit/b7d98b0c7efa765824433e54588fb7da2d719e8e))

## [0.11.1](https://github.com/AksharP5/cohall/compare/v0.11.0...v0.11.1) (2026-10-05)


### Bug Fixes

* **setup:** unblock client repair and reject missing relays early ([#171](https://github.com/AksharP5/cohall/issues/171)) ([dbf2d0d](https://github.com/AksharP5/cohall/commit/dbf2d0d1c94297335325fe3657835cccf7f4bc3c))

## [0.11.0](https://github.com/AksharP5/cohall/compare/v0.10.2...v0.11.0) (2026-10-04)


### Features

* **setup:** guide onboarding and verify agent MCP connections ([b962ce9](https://github.com/AksharP5/cohall/commit/b962ce9e3b8d26e5d33e97e789e7153bdc374f6f))

## [0.10.2](https://github.com/AksharP5/cohall/compare/v0.10.1...v0.10.2) (2026-10-04)


### Bug Fixes

* **client:** cancel pairing response body reads ([#165](https://github.com/AksharP5/cohall/issues/165)) ([92702ee](https://github.com/AksharP5/cohall/commit/92702eed5ce582f7086fa12f45bd5acb1cc80a24))
* **device:** allow workspace names beginning with two dots ([#163](https://github.com/AksharP5/cohall/issues/163)) ([5764e37](https://github.com/AksharP5/cohall/commit/5764e37935502e861316c46b36b0e0db868a66c4))
* **device:** reject attachment FIFOs without blocking ([#162](https://github.com/AksharP5/cohall/issues/162)) ([7eae2ca](https://github.com/AksharP5/cohall/commit/7eae2ca46d1dfbbb6fa91a0236d137b52dc0f9c3))
* **mcp:** stop cancelled attachment downloads before writing ([#164](https://github.com/AksharP5/cohall/issues/164)) ([1b91dc4](https://github.com/AksharP5/cohall/commit/1b91dc453e44f72051729fe32787d33b1d275b4e))
* **relay:** change addresses while workers are connected ([#166](https://github.com/AksharP5/cohall/issues/166)) ([87c3baa](https://github.com/AksharP5/cohall/commit/87c3baa886bd887bb7aaf00d76bcea44e8cbe000))

## [0.10.1](https://github.com/AksharP5/cohall/compare/v0.10.0...v0.10.1) (2026-10-04)


### Bug Fixes

* **cli:** prevent oversized files from bypassing input limits ([#160](https://github.com/AksharP5/cohall/issues/160)) ([c6ef1d1](https://github.com/AksharP5/cohall/commit/c6ef1d1b31454b3baf755944cd0c6ef7021594c3))
* **config:** ignore invalid XDG directories ([#157](https://github.com/AksharP5/cohall/issues/157)) ([10e9acb](https://github.com/AksharP5/cohall/commit/10e9acbfdd2839e12b384467b568260c183a88ef))
* **providers:** preserve multipart OpenCode answers ([#161](https://github.com/AksharP5/cohall/issues/161)) ([219c988](https://github.com/AksharP5/cohall/commit/219c988ccfd5b3725242da5cbcab1ac27da63cf2))
* **relay:** keep usage available for all retained devices ([#159](https://github.com/AksharP5/cohall/issues/159)) ([a01b960](https://github.com/AksharP5/cohall/commit/a01b960437011148059871fb46d0fa14ab40361d))

## [0.10.0](https://github.com/AksharP5/cohall/compare/v0.9.0...v0.10.0) (2026-10-04)


### Features

* **tasks:** answer worker questions without restarting tasks ([#107](https://github.com/AksharP5/cohall/issues/107)) ([02c11a2](https://github.com/AksharP5/cohall/commit/02c11a27ca5b419eb721ed866331d350322406b8))
* **tasks:** recover submissions after a lost response ([#113](https://github.com/AksharP5/cohall/issues/113)) ([ced2061](https://github.com/AksharP5/cohall/commit/ced20612e70b44d653b6d0e3470722aa12524cc8))
* **tasks:** stop delegated coding work at a deadline ([#111](https://github.com/AksharP5/cohall/issues/111)) ([c221892](https://github.com/AksharP5/cohall/commit/c221892981c14478006fecd86c92e74750fe4f53))


### Bug Fixes

* **attachments:** bound local file reads after size checks ([#117](https://github.com/AksharP5/cohall/issues/117)) ([3c170e3](https://github.com/AksharP5/cohall/commit/3c170e3040add5216a835dbd9b7285993ee92f8a))
* **client:** read large task traces without relaxing other limits ([#138](https://github.com/AksharP5/cohall/issues/138)) ([48b7022](https://github.com/AksharP5/cohall/commit/48b70227717a118f8f091f84b8931e3179728ca5))
* **device:** clean task files before cancellation completes ([#127](https://github.com/AksharP5/cohall/issues/127)) ([9c7910e](https://github.com/AksharP5/cohall/commit/9c7910e862851b2500602a5f0f1b60fa33f0e6a7))
* **device:** reconnect when relay connections stall ([#129](https://github.com/AksharP5/cohall/issues/129)) ([c734f1d](https://github.com/AksharP5/cohall/commit/c734f1dcee1f1aa55b6a8883ba61a19aa2e48c21))
* **device:** reject queued work for disabled providers ([#152](https://github.com/AksharP5/cohall/issues/152)) ([baf441b](https://github.com/AksharP5/cohall/commit/baf441b9feae9398a34d72f0bb8d263ca9298ace))
* **device:** restore task status after reconnect ([#150](https://github.com/AksharP5/cohall/issues/150)) ([902c49a](https://github.com/AksharP5/cohall/commit/902c49ac626a6b5b606cfce4e0b6cc697c495266))
* **device:** retry relay switches without starting stopped workers ([#134](https://github.com/AksharP5/cohall/issues/134)) ([5a3817b](https://github.com/AksharP5/cohall/commit/5a3817b911f829a386fc11685f36f2abe3495c57))
* **device:** stop coding providers before worker exit ([#119](https://github.com/AksharP5/cohall/issues/119)) ([5835dc5](https://github.com/AksharP5/cohall/commit/5835dc5223333836f18ad4251f7d8d0035538934))
* **discovery:** read large device inventories through bounded pages ([#142](https://github.com/AksharP5/cohall/issues/142)) ([e02bf88](https://github.com/AksharP5/cohall/commit/e02bf884f3d7b139b70510feb5f323e5b76029ae))
* **doctor:** warn about unavailable gateways in automatic mode ([#146](https://github.com/AksharP5/cohall/issues/146)) ([44cbbdb](https://github.com/AksharP5/cohall/commit/44cbbdb1d4d7c4d1b4bff2d6f7015f2888c2c2eb))
* **mcp:** preserve results when requester waits are cancelled ([#123](https://github.com/AksharP5/cohall/issues/123)) ([ef7ca4a](https://github.com/AksharP5/cohall/commit/ef7ca4a13eddf1418c64e56df9a4eabd991cb998))
* **providers:** reject answers lost to event limits ([#122](https://github.com/AksharP5/cohall/issues/122)) ([5d2877b](https://github.com/AksharP5/cohall/commit/5d2877b07d3d4cc9db351a102c0a4e1145126efd))
* **relay:** preserve Bot questions completed while offline ([#151](https://github.com/AksharP5/cohall/issues/151)) ([024a319](https://github.com/AksharP5/cohall/commit/024a3199a171506963ac888d06bfccbb2ff5a0f7))
* **relay:** release Bot slots after rejected questions ([#154](https://github.com/AksharP5/cohall/issues/154)) ([6714f25](https://github.com/AksharP5/cohall/commit/6714f25536df87aeaccf8cfa887fccbffc72ac0a))
* **relay:** settle worker replies after history pruning ([#149](https://github.com/AksharP5/cohall/issues/149)) ([4bec2fd](https://github.com/AksharP5/cohall/commit/4bec2fd1e74873d0964bdf3bf15b8a9e9d03c1ea))
* **service:** honor the Linux user config directory ([#155](https://github.com/AksharP5/cohall/issues/155)) ([4d74a5e](https://github.com/AksharP5/cohall/commit/4d74a5edb591b7d197c2e26d70b83b06e82ff255))
* **service:** keep pnpm workers on the upgraded version ([#145](https://github.com/AksharP5/cohall/issues/145)) ([d72fc2c](https://github.com/AksharP5/cohall/commit/d72fc2cac0eadbb1991bdd848780f1a52b37b8a9))
* **setup:** preserve worker settings when repairing setup ([#153](https://github.com/AksharP5/cohall/issues/153)) ([9845f49](https://github.com/AksharP5/cohall/commit/9845f4982996c920e8f1aa3519264164d859f3bd))
* **tasks:** finish offline deadlines and confirm cancellation ([#118](https://github.com/AksharP5/cohall/issues/118)) ([639d185](https://github.com/AksharP5/cohall/commit/639d185b41572eb8c67f5f59c6d6fdbceb77a357))
* **tasks:** honor wait timeouts through relay responses ([#126](https://github.com/AksharP5/cohall/issues/126)) ([7918a3c](https://github.com/AksharP5/cohall/commit/7918a3c96a3c5079f5389b09d7adcc5202e7108b))
* **tasks:** preserve cancellation acknowledgements after reconnect ([#110](https://github.com/AksharP5/cohall/issues/110)) ([a5d503e](https://github.com/AksharP5/cohall/commit/a5d503e88a4a1585a595e2fea5ef1cf49e354c12))
* **upgrade:** keep unfinished restarts when changing versions ([#141](https://github.com/AksharP5/cohall/issues/141)) ([32bebb0](https://github.com/AksharP5/cohall/commit/32bebb079cebb66c6731000f9e2c0764cc04f798))
* **upgrade:** preserve newer installations when latest is older ([#103](https://github.com/AksharP5/cohall/issues/103)) ([1932a6a](https://github.com/AksharP5/cohall/commit/1932a6a359f5481a0ba11f9b6368b46c85c48553))
* **upgrade:** preserve unfinished restarts and validate recovery ([#137](https://github.com/AksharP5/cohall/issues/137)) ([c5c7930](https://github.com/AksharP5/cohall/commit/c5c7930ee1943bc1dc6bc847ed648b8368a3d2e8))
* **upgrade:** reject Windows tasks using a different installation ([#131](https://github.com/AksharP5/cohall/issues/131)) ([5c3987f](https://github.com/AksharP5/cohall/commit/5c3987f75ad3532788235c7195e120f65e75276f))
* **upgrade:** verify global installations before changing them ([#156](https://github.com/AksharP5/cohall/issues/156)) ([068e619](https://github.com/AksharP5/cohall/commit/068e619490173d1bbfcfbebcb218c8559ce61a2a))

## [0.9.0](https://github.com/AksharP5/cohall/compare/v0.8.0...v0.9.0) (2026-09-30)


### Features

* **devices:** show queue depth and oldest wait ([#95](https://github.com/AksharP5/cohall/issues/95)) ([f9a6f94](https://github.com/AksharP5/cohall/commit/f9a6f943b61a22840ce4be73f79a965fb5a193c3))
* **tasks:** report bounded worker progress ([#97](https://github.com/AksharP5/cohall/issues/97)) ([ced7062](https://github.com/AksharP5/cohall/commit/ced706251800fb4daa47f5ef9fe8e2672c9d445a))


### Bug Fixes

* **doctor:** report rejected client credentials ([#92](https://github.com/AksharP5/cohall/issues/92)) ([8744622](https://github.com/AksharP5/cohall/commit/87446220f84753d18b29d670dc5636c3036ac502))
* **mcp:** warn when upgrades need a connection restart ([#99](https://github.com/AksharP5/cohall/issues/99)) ([106e4a6](https://github.com/AksharP5/cohall/commit/106e4a645d0cf0814195ca8387cc45b2cb630c86))

## [0.8.0](https://github.com/AksharP5/cohall/compare/v0.7.0...v0.8.0) (2026-09-27)


### Features

* **doctor:** verify MCP server exposes tools ([#89](https://github.com/AksharP5/cohall/issues/89)) ([bee2abc](https://github.com/AksharP5/cohall/commit/bee2abcf64bd5715a88c560d07b8515455cd90d1))

## [0.7.0](https://github.com/AksharP5/cohall/compare/v0.6.2...v0.7.0) (2026-09-26)


### Features

* **delegation:** exchange bounded task files ([#86](https://github.com/AksharP5/cohall/issues/86)) ([8a2f808](https://github.com/AksharP5/cohall/commit/8a2f80841d52a189736a17b991277eaf0c267f23))
* **tasks:** surface completed work in a client inbox ([#84](https://github.com/AksharP5/cohall/issues/84)) ([a7a367f](https://github.com/AksharP5/cohall/commit/a7a367ff1ffcf9aa77d971d8f83d419154bbb656))

## [0.6.2](https://github.com/AksharP5/cohall/compare/v0.6.1...v0.6.2) (2026-09-24)


### Bug Fixes

* **bot:** retain cancellation limits after uncertain dispatch ([#81](https://github.com/AksharP5/cohall/issues/81)) ([e324530](https://github.com/AksharP5/cohall/commit/e324530ee578bae7fd5a244a70daffa4304d8eb7))
* **cli:** reject invalid timeouts before sending work ([#70](https://github.com/AksharP5/cohall/issues/70)) ([bac67e9](https://github.com/AksharP5/cohall/commit/bac67e9a2dc8c9c460f2b5df7b882d098177c5ae))
* **config:** reject files as workspace roots ([#75](https://github.com/AksharP5/cohall/issues/75)) ([7b86305](https://github.com/AksharP5/cohall/commit/7b86305f36f68d264441c0d09fabbcbc23f457ae))
* **delegation:** keep child tasks out of blocked parent slots ([#80](https://github.com/AksharP5/cohall/issues/80)) ([5b1e891](https://github.com/AksharP5/cohall/commit/5b1e891244c913d752b98015a28f30d6dd9b237a))
* **deps:** update packages with published advisories ([#77](https://github.com/AksharP5/cohall/issues/77)) ([10801c9](https://github.com/AksharP5/cohall/commit/10801c9bc620b61da73b33480628ece4e0d1b583))
* **pairing:** track the source of worker requests ([#79](https://github.com/AksharP5/cohall/issues/79)) ([5f383c6](https://github.com/AksharP5/cohall/commit/5f383c6ec8c5068417fcb7bdd915aed4976e71dc))
* **provider:** finish cancellation before releasing the worker ([#74](https://github.com/AksharP5/cohall/issues/74)) ([a4ff068](https://github.com/AksharP5/cohall/commit/a4ff0684be9d1fbbc543d141537f2d0d5232559d))
* **relay:** isolate failed device connections ([#72](https://github.com/AksharP5/cohall/issues/72)) ([035868d](https://github.com/AksharP5/cohall/commit/035868d72fcf5894ff8dcf71407951522bf66d1c))
* **service:** retain the configured file and Node runtime ([#73](https://github.com/AksharP5/cohall/issues/73)) ([9811d1b](https://github.com/AksharP5/cohall/commit/9811d1b83bc9e8249f7f514c200967e110f7befc))
* **tasks:** preserve continuity after reconnects ([#76](https://github.com/AksharP5/cohall/issues/76)) ([3b22717](https://github.com/AksharP5/cohall/commit/3b2271726316d6b6364fda3a8adbecaf69149342))
* **windows:** launch providers, upgrades, and background workers reliably ([#78](https://github.com/AksharP5/cohall/issues/78)) ([6ccc4f8](https://github.com/AksharP5/cohall/commit/6ccc4f89550dcb22449d3035daa96af716c2558e))

## [0.6.1](https://github.com/AksharP5/cohall/compare/v0.6.0...v0.6.1) (2026-09-23)


### Bug Fixes

* **bot:** release rejected tasks without waiting six hours ([#67](https://github.com/AksharP5/cohall/issues/67)) ([e0d7a06](https://github.com/AksharP5/cohall/commit/e0d7a06545095c1fc52473b90cbff962dff2fd67))
* **upgrade:** preserve recovery state and resolve trusted tools ([#66](https://github.com/AksharP5/cohall/issues/66)) ([bccfb18](https://github.com/AksharP5/cohall/commit/bccfb18ccc278fdbc1caede52bdeb70f56d16d81))

## [0.6.0](https://github.com/AksharP5/cohall/compare/v0.5.6...v0.6.0) (2026-09-23)


### Features

* message Grok Bots across devices ([#64](https://github.com/AksharP5/cohall/issues/64)) ([377ef7c](https://github.com/AksharP5/cohall/commit/377ef7ce3514446c5262fac2f76bebf15405bbe9))

## [0.5.6](https://github.com/AksharP5/cohall/compare/v0.5.5...v0.5.6) (2026-08-13)


### Bug Fixes

* **provider:** pass OpenCode prompt before files ([#62](https://github.com/AksharP5/cohall/issues/62)) ([d4a7cd7](https://github.com/AksharP5/cohall/commit/d4a7cd713ef1fb450967c6e746bb221d7edaf5a0))

## [0.5.5](https://github.com/AksharP5/cohall/compare/v0.5.4...v0.5.5) (2026-08-13)


### Bug Fixes

* **provider:** keep OpenCode delegation reliable ([#60](https://github.com/AksharP5/cohall/issues/60)) ([ebc1980](https://github.com/AksharP5/cohall/commit/ebc19801969472e10aa44e44205117b7e6088d57))

## [0.5.4](https://github.com/AksharP5/cohall/compare/v0.5.3...v0.5.4) (2026-08-11)


### Bug Fixes

* **provider:** keep tasks alive after oversized events ([#58](https://github.com/AksharP5/cohall/issues/58)) ([ac401a2](https://github.com/AksharP5/cohall/commit/ac401a2c471d3addd1bbbbd0ff97a452990f7e02))

## [0.5.3](https://github.com/AksharP5/cohall/compare/v0.5.2...v0.5.3) (2026-08-10)


### Bug Fixes

* **device:** trust distro-packaged npm ([#56](https://github.com/AksharP5/cohall/issues/56)) ([60de35d](https://github.com/AksharP5/cohall/commit/60de35dff54847b221f46cd89744cd0acef732a9))

## [0.5.2](https://github.com/AksharP5/cohall/compare/v0.5.1...v0.5.2) (2026-08-10)


### Bug Fixes

* **device:** support confined and Homebrew upgrades ([#54](https://github.com/AksharP5/cohall/issues/54)) ([80759fd](https://github.com/AksharP5/cohall/commit/80759fdaefa03fd8f6c7b6fd0a3f72b09c3b3d39))

## [0.5.1](https://github.com/AksharP5/cohall/compare/v0.5.0...v0.5.1) (2026-08-10)


### Bug Fixes

* **relay:** reject upgrades for legacy daemons ([#52](https://github.com/AksharP5/cohall/issues/52)) ([d4ab660](https://github.com/AksharP5/cohall/commit/d4ab660cce5489f6f572e221e71fc4ff6a412287))

## [0.5.0](https://github.com/AksharP5/cohall/compare/v0.4.10...v0.5.0) (2026-08-10)


### Features

* add safe all-device operations ([#47](https://github.com/AksharP5/cohall/issues/47)) ([34da34f](https://github.com/AksharP5/cohall/commit/34da34fd57cbde624f6c9f2dc171a2644a84faf0))
* **cli:** make device setup guided ([#44](https://github.com/AksharP5/cohall/issues/44)) ([0330094](https://github.com/AksharP5/cohall/commit/033009416a97d6158af978589de92f77b4d1c3b7))
* **relay:** make relay moves recoverable ([#46](https://github.com/AksharP5/cohall/issues/46)) ([851ddff](https://github.com/AksharP5/cohall/commit/851ddff4dcd8545477b729c8f5509a3b145fd759))


### Bug Fixes

* **device:** trust service manager executables ([#50](https://github.com/AksharP5/cohall/issues/50)) ([f150574](https://github.com/AksharP5/cohall/commit/f1505743621647e3ff8f239f2ebd6b11c9a9c09a))
* **relay:** harden relay moves ([#48](https://github.com/AksharP5/cohall/issues/48)) ([fd8c8f3](https://github.com/AksharP5/cohall/commit/fd8c8f3f5d4a14deace8c82e3bcb043f33968127))
* **relay:** make all-device maintenance recoverable ([#49](https://github.com/AksharP5/cohall/issues/49)) ([63fd304](https://github.com/AksharP5/cohall/commit/63fd304fe6c81c4d71122afe2bc2ca8899b0e117))

## [0.4.10](https://github.com/AksharP5/cohall/compare/v0.4.9...v0.4.10) (2026-08-09)


### Bug Fixes

* **device:** preserve macOS provider startup ([#42](https://github.com/AksharP5/cohall/issues/42)) ([aef9f0d](https://github.com/AksharP5/cohall/commit/aef9f0db5ff2360e6bf38774d6b3350804b46f0e))

## [0.4.9](https://github.com/AksharP5/cohall/compare/v0.4.8...v0.4.9) (2026-08-09)


### Bug Fixes

* harden cross-device runtime boundaries ([#40](https://github.com/AksharP5/cohall/issues/40)) ([8f0090d](https://github.com/AksharP5/cohall/commit/8f0090d42edc7067ad695eb378d2f8810ea126d7))

## [0.4.8](https://github.com/AksharP5/cohall/compare/v0.4.7...v0.4.8) (2026-08-09)


### Bug Fixes

* **docs:** make public onboarding concise and private-safe ([#38](https://github.com/AksharP5/cohall/issues/38)) ([d9bdd8a](https://github.com/AksharP5/cohall/commit/d9bdd8a6b866e3cc659a71c464b3c0580d272dec))

## [0.4.7](https://github.com/AksharP5/cohall/compare/v0.4.6...v0.4.7) (2026-08-09)


### Bug Fixes

* **skill:** carry conversation context into handoffs ([#36](https://github.com/AksharP5/cohall/issues/36)) ([f96382f](https://github.com/AksharP5/cohall/commit/f96382ff2385b3825307cbf838dd3e805ce27d8b))

## [0.4.6](https://github.com/AksharP5/cohall/compare/v0.4.5...v0.4.6) (2026-08-08)


### Bug Fixes

* **skill:** explain cross-device workflows and recovery ([#34](https://github.com/AksharP5/cohall/issues/34)) ([0bba7b9](https://github.com/AksharP5/cohall/commit/0bba7b9645d2c1f577332ebb21a885b973fc6e80))

## [0.4.5](https://github.com/AksharP5/cohall/compare/v0.4.4...v0.4.5) (2026-08-07)


### Bug Fixes

* **relay:** keep upgrades available and forget stale devices ([#32](https://github.com/AksharP5/cohall/issues/32)) ([d5b054d](https://github.com/AksharP5/cohall/commit/d5b054db37b8e2737af7540cac4f74f64e457a7f))

## [0.4.4](https://github.com/AksharP5/cohall/compare/v0.4.3...v0.4.4) (2026-08-07)


### Bug Fixes

* **upgrade:** retain delegated restart receipts ([2c7e9c7](https://github.com/AksharP5/cohall/commit/2c7e9c713baff421c21f3780991f9ffcb0536d1d))

## [0.4.3](https://github.com/AksharP5/cohall/compare/v0.4.2...v0.4.3) (2026-08-07)


### Bug Fixes

* **upgrade:** persist self-restart progress ([b06ae1a](https://github.com/AksharP5/cohall/commit/b06ae1a4ed1ac467f44e118e630e78fca5a9aadb))

## [0.4.2](https://github.com/AksharP5/cohall/compare/v0.4.1...v0.4.2) (2026-08-07)


### Bug Fixes

* **upgrade:** detect service installation mismatches ([19bf066](https://github.com/AksharP5/cohall/commit/19bf06674d6fac87576f804e92d863d5c673dda0))

## [0.4.1](https://github.com/AksharP5/cohall/compare/v0.4.0...v0.4.1) (2026-08-07)


### Bug Fixes

* **device:** bound relay message buffering ([15b975e](https://github.com/AksharP5/cohall/commit/15b975eb658ac8b1140ed0481ab4726543265ca4))
* **providers:** bound JSON events while streaming ([7e0a4fc](https://github.com/AksharP5/cohall/commit/7e0a4fccc1b68e630b0b8bb553bbb66b84795798))
* **providers:** preserve custom config for nested delegation ([#21](https://github.com/AksharP5/cohall/issues/21)) ([63c95f8](https://github.com/AksharP5/cohall/commit/63c95f84f00ad03ad8d017696a5a87cbb8c6c05d))
* **upgrade:** restart already-current services ([a2c775f](https://github.com/AksharP5/cohall/commit/a2c775fe48a4dffda54ea7537f34b1a2b6d1e6ed))

## [0.4.0](https://github.com/AksharP5/cohall/compare/v0.3.4...v0.4.0) (2026-08-07)


### Features

* **cli:** upgrade Cohall and restart managed services ([#17](https://github.com/AksharP5/cohall/issues/17)) ([b366eff](https://github.com/AksharP5/cohall/commit/b366eff03d6e57d41bcb4a799f49211408f160d2))


### Bug Fixes

* **providers:** keep OpenCode prompts out of process arguments ([#20](https://github.com/AksharP5/cohall/issues/20)) ([30e0756](https://github.com/AksharP5/cohall/commit/30e07563acb197940274e5eb6a0a442048c1a9dd))
* **security:** keep credentials scoped to their relay ([#19](https://github.com/AksharP5/cohall/issues/19)) ([25a0973](https://github.com/AksharP5/cohall/commit/25a0973bde1d658c6f9ffa8d4fb5c0696b2f94db))

## [0.3.4](https://github.com/AksharP5/cohall/compare/v0.3.3...v0.3.4) (2026-08-06)


### Bug Fixes

* stream large provider event output ([565259a](https://github.com/AksharP5/cohall/commit/565259a59e45257785958fbc8430bcbfd30606a1))

## [0.3.3](https://github.com/AksharP5/cohall/compare/v0.3.2...v0.3.3) (2026-08-06)


### Bug Fixes

* patch MCP dependencies and release runtime ([#13](https://github.com/AksharP5/cohall/issues/13)) ([4155c00](https://github.com/AksharP5/cohall/commit/4155c00583cbe71e0afd85cc0438085dbdfa546c))

## [0.3.2](https://github.com/AksharP5/cohall/compare/v0.3.1...v0.3.2) (2026-08-06)


### Bug Fixes

* make setup and provider diagnostics reliable ([#11](https://github.com/AksharP5/cohall/issues/11)) ([3c621c7](https://github.com/AksharP5/cohall/commit/3c621c7b2c13ba192ced7d93319cc41df3af256e))

## [0.3.1](https://github.com/AksharP5/cohall/compare/v0.3.0...v0.3.1) (2026-08-06)


### Bug Fixes

* make Codex and OpenCode delegation reliable ([974e0d1](https://github.com/AksharP5/cohall/commit/974e0d127a56060ee9fec0210b138a0879dde9d8))

## [0.3.0](https://github.com/AksharP5/cohall/compare/v0.2.0...v0.3.0) (2026-08-06)


### Features

* add durable task tracing ([b7c2564](https://github.com/AksharP5/cohall/commit/b7c2564c770453a3c67821a9521aacac4f4a58e2))

## 0.2.0 (2026-08-05)

- Initial public release of the CLI, embedded agent skill, optional MCP server,
  self-hosted relay, and cross-device delegation runtime.
