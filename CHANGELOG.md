# Changelog

## [0.17.0](https://github.com/AksharP5/cohall/compare/v0.16.8...v0.17.0) (2026-12-28)


### Features

* **auth:** let owners limit a paired client to its own tasks and selected workers ([#583](https://github.com/AksharP5/cohall/issues/583)) ([bb554de](https://github.com/AksharP5/cohall/commit/bb554deb9453dfded4c7b78f1a8a9f79d846ed6d))
* **cli:** show device work and availability live ([#193](https://github.com/AksharP5/cohall/issues/193)) ([b2f8fb6](https://github.com/AksharP5/cohall/commit/b2f8fb649e75092b3bd196466240fa968bf26c84))
* **delegation:** exchange bounded task files ([#86](https://github.com/AksharP5/cohall/issues/86)) ([8a2f808](https://github.com/AksharP5/cohall/commit/8a2f80841d52a189736a17b991277eaf0c267f23))
* **device:** describe specialties for easier target selection ([#191](https://github.com/AksharP5/cohall/issues/191)) ([2ba74b9](https://github.com/AksharP5/cohall/commit/2ba74b972a6896f014829456013243c6088890ef))
* **device:** let custom supervisors restart workers after remote upgrades ([#597](https://github.com/AksharP5/cohall/issues/597)) ([455b7ea](https://github.com/AksharP5/cohall/commit/455b7eaffe4c28fa051eaf3e93827fc928c7b7f2))
* **devices:** show queue depth and oldest wait ([#95](https://github.com/AksharP5/cohall/issues/95)) ([f9a6f94](https://github.com/AksharP5/cohall/commit/f9a6f943b61a22840ce4be73f79a965fb5a193c3))
* **doctor:** verify MCP server exposes tools ([#89](https://github.com/AksharP5/cohall/issues/89)) ([bee2abc](https://github.com/AksharP5/cohall/commit/bee2abcf64bd5715a88c560d07b8515455cd90d1))
* **grok:** give bot requests a deadline so one stuck request cannot block the rest ([#440](https://github.com/AksharP5/cohall/issues/440)) ([0837aae](https://github.com/AksharP5/cohall/commit/0837aae5de24ce31ac64ffe7560e4830c1923d30))
* message Grok Bots across devices ([#64](https://github.com/AksharP5/cohall/issues/64)) ([377ef7c](https://github.com/AksharP5/cohall/commit/377ef7ce3514446c5262fac2f76bebf15405bbe9))
* **relay:** encrypt task history and backups on new relays ([#584](https://github.com/AksharP5/cohall/issues/584)) ([2f36fa6](https://github.com/AksharP5/cohall/commit/2f36fa6750de1a22174fdf93cc1c65c1f63493e5))
* **relay:** expire finished tasks after a configurable number of days ([#582](https://github.com/AksharP5/cohall/issues/582)) ([f1946aa](https://github.com/AksharP5/cohall/commit/f1946aaacce4f375433fb5847d1a475b86eaafde))
* **setup:** guide onboarding and verify agent MCP connections ([b962ce9](https://github.com/AksharP5/cohall/commit/b962ce9e3b8d26e5d33e97e789e7153bdc374f6f))
* **tasks:** answer worker questions without restarting tasks ([#107](https://github.com/AksharP5/cohall/issues/107)) ([02c11a2](https://github.com/AksharP5/cohall/commit/02c11a27ca5b419eb721ed866331d350322406b8))
* **tasks:** recover submissions after a lost response ([#113](https://github.com/AksharP5/cohall/issues/113)) ([ced2061](https://github.com/AksharP5/cohall/commit/ced20612e70b44d653b6d0e3470722aa12524cc8))
* **tasks:** report bounded worker progress ([#97](https://github.com/AksharP5/cohall/issues/97)) ([ced7062](https://github.com/AksharP5/cohall/commit/ced706251800fb4daa47f5ef9fe8e2672c9d445a))
* **tasks:** stop delegated coding work at a deadline ([#111](https://github.com/AksharP5/cohall/issues/111)) ([c221892](https://github.com/AksharP5/cohall/commit/c221892981c14478006fecd86c92e74750fe4f53))
* **tasks:** surface completed work in a client inbox ([#84](https://github.com/AksharP5/cohall/issues/84)) ([a7a367f](https://github.com/AksharP5/cohall/commit/a7a367ff1ffcf9aa77d971d8f83d419154bbb656))
* **upgrade:** let the relay owner upgrade one worker by device ID ([#501](https://github.com/AksharP5/cohall/issues/501)) ([b2fb913](https://github.com/AksharP5/cohall/commit/b2fb91334effffd4d04f0e8e3236ea69e884a5ea))


### Bug Fixes

* **attachments:** bound local file reads after size checks ([#117](https://github.com/AksharP5/cohall/issues/117)) ([3c170e3](https://github.com/AksharP5/cohall/commit/3c170e3040add5216a835dbd9b7285993ee92f8a))
* **auth:** keep active devices paired automatically ([#242](https://github.com/AksharP5/cohall/issues/242)) ([9811828](https://github.com/AksharP5/cohall/commit/98118285728a05cb6bac8bca5e97ec99631f20ce))
* **auth:** keep owner tokens working with devices and backups ([#207](https://github.com/AksharP5/cohall/issues/207)) ([90d8e14](https://github.com/AksharP5/cohall/commit/90d8e142b4adcebfc7108a90f0500048e14c136b))
* **auth:** keep pairing tokens usable after a role mismatch ([#589](https://github.com/AksharP5/cohall/issues/589)) ([ef7f020](https://github.com/AksharP5/cohall/commit/ef7f020db7497a1845ff406923b01897f61500c7))
* **bot:** release rejected tasks without waiting six hours ([#67](https://github.com/AksharP5/cohall/issues/67)) ([e0d7a06](https://github.com/AksharP5/cohall/commit/e0d7a06545095c1fc52473b90cbff962dff2fd67))
* **bot:** retain cancellation limits after uncertain dispatch ([#81](https://github.com/AksharP5/cohall/issues/81)) ([e324530](https://github.com/AksharP5/cohall/commit/e324530ee578bae7fd5a244a70daffa4304d8eb7))
* **bots:** accept bot and device names that contain a slash ([#395](https://github.com/AksharP5/cohall/issues/395)) ([872c2f2](https://github.com/AksharP5/cohall/commit/872c2f21a52a66546bac9ab60cea761151c68f06))
* **bots:** fail a Bot task at once when Grok Bot refuses its prompt ([#364](https://github.com/AksharP5/cohall/issues/364)) ([d3faa00](https://github.com/AksharP5/cohall/commit/d3faa0070b633819ade376959a5c62017ab1d49b))
* **bots:** keep UUID-qualified targets bound to the exact bot ID ([#452](https://github.com/AksharP5/cohall/issues/452)) ([92724f8](https://github.com/AksharP5/cohall/commit/92724f8d36db7d0f56621698a6d080e37aafc3b9))
* **bots:** let a Bot repeat its delivered reply without a false failure ([#367](https://github.com/AksharP5/cohall/issues/367)) ([c3b4382](https://github.com/AksharP5/cohall/commit/c3b4382d2fe169383f4e7770864985441dcda195))
* **bots:** say when a Grok Bot gateway is unavailable instead of listing no bots ([#356](https://github.com/AksharP5/cohall/issues/356)) ([e1fd17a](https://github.com/AksharP5/cohall/commit/e1fd17a2bcafbbc1db84d8ed664812c1978a76d5))
* **cli:** accept Markdown lists and other dash-led option values ([#253](https://github.com/AksharP5/cohall/issues/253)) ([0299b48](https://github.com/AksharP5/cohall/commit/0299b483fbb3cdd54e601edf1188aa838ed2c561))
* **cli:** accept positional prompts that begin with a dash ([#334](https://github.com/AksharP5/cohall/issues/334)) ([4eabba2](https://github.com/AksharP5/cohall/commit/4eabba2110212713b8d822f1339b67e5dd62ec76))
* **cli:** check the credentials and workspaces Cohall actually uses ([#382](https://github.com/AksharP5/cohall/issues/382)) ([ad53dc6](https://github.com/AksharP5/cohall/commit/ad53dc67e046adf42c4cb6141277e35c15baec71))
* **cli:** clear the inbox entry of a result that wait returns ([#351](https://github.com/AksharP5/cohall/issues/351)) ([6b7e183](https://github.com/AksharP5/cohall/commit/6b7e183e43bcad98d4931f441b14613457f7e051))
* **cli:** clear the saved model and Grok gateway with empty values ([#326](https://github.com/AksharP5/cohall/issues/326)) ([a800203](https://github.com/AksharP5/cohall/commit/a800203e60f8bfde0e21e7998e6e90cceadadd89))
* **client:** cancel pairing response body reads ([#165](https://github.com/AksharP5/cohall/issues/165)) ([92702ee](https://github.com/AksharP5/cohall/commit/92702eed5ce582f7086fa12f45bd5acb1cc80a24))
* **client:** keep echoed credentials out of relay errors ([#613](https://github.com/AksharP5/cohall/issues/613)) ([c5889c9](https://github.com/AksharP5/cohall/commit/c5889c9cf2efcac23b37ebfc41b6131f3cad3866))
* **client:** keep worker questions working when the relay restarts during lookup ([#542](https://github.com/AksharP5/cohall/issues/542)) ([88c71d5](https://github.com/AksharP5/cohall/commit/88c71d510284b9d3092ba684dd027745bd5e6ba0))
* **client:** read large task traces without relaxing other limits ([#138](https://github.com/AksharP5/cohall/issues/138)) ([48b7022](https://github.com/AksharP5/cohall/commit/48b70227717a118f8f091f84b8931e3179728ca5))
* **client:** recover device watch after interrupted responses ([#228](https://github.com/AksharP5/cohall/issues/228)) ([b6cf546](https://github.com/AksharP5/cohall/commit/b6cf5464633596fa202e086b383796c4505343a3))
* **client:** report redirects at the configured relay address ([#380](https://github.com/AksharP5/cohall/issues/380)) ([5bf5245](https://github.com/AksharP5/cohall/commit/5bf5245b05efac549e161fa7333acba9663a33e8))
* **client:** return finished results when the inbox update stalls ([#635](https://github.com/AksharP5/cohall/issues/635)) ([a064197](https://github.com/AksharP5/cohall/commit/a0641977555deb97552f692d399066b6085792b4))
* **client:** ride out a brief relay outage when sending a task ([#436](https://github.com/AksharP5/cohall/issues/436)) ([41883c7](https://github.com/AksharP5/cohall/commit/41883c7b0b03da66eb3257c5aa6f0b02aef387fe))
* **client:** say how to replace a rejected owner token ([#426](https://github.com/AksharP5/cohall/issues/426)) ([d0c8c97](https://github.com/AksharP5/cohall/commit/d0c8c979a9b4297ef98ca9083268d2916c428b09))
* **client:** say why the relay refused or could not be reached ([#414](https://github.com/AksharP5/cohall/issues/414)) ([61413b7](https://github.com/AksharP5/cohall/commit/61413b7dc6f5c38515ce931d83c69e9e46215727))
* **client:** show why the relay could not be reached ([#269](https://github.com/AksharP5/cohall/issues/269)) ([9fec7e3](https://github.com/AksharP5/cohall/commit/9fec7e35e18b2720ed28002d8920741b2c8aaa62))
* **cli:** explain how to clear a duplicate device name after pairing again ([#416](https://github.com/AksharP5/cohall/issues/416)) ([858d31d](https://github.com/AksharP5/cohall/commit/858d31dadd9f7e76d1f520c24cbe6244c101edb4))
* **cli:** find the running user relay when status has no local database ([#588](https://github.com/AksharP5/cohall/issues/588)) ([a7ddd37](https://github.com/AksharP5/cohall/commit/a7ddd379f63709fb6bf77e5f54410b489ed60224))
* **cli:** keep answers, questions, and status checks working through a relay restart ([#530](https://github.com/AksharP5/cohall/issues/530)) ([5dc53a5](https://github.com/AksharP5/cohall/commit/5dc53a5b2e5d6a03452f943c1093ab52e08c7899))
* **cli:** keep following traces through relay restarts ([#279](https://github.com/AksharP5/cohall/issues/279)) ([2c2b48c](https://github.com/AksharP5/cohall/commit/2c2b48c36aab293101c8750388c04488e4d8e644))
* **cli:** keep inline values out of unknown option errors ([#598](https://github.com/AksharP5/cohall/issues/598)) ([d8d9b2a](https://github.com/AksharP5/cohall/commit/d8d9b2a1f0cbe9d0a593529de3f8013ea8409a5e))
* **cli:** keep worker-only pairing when settings change ([#596](https://github.com/AksharP5/cohall/issues/596)) ([f52da4d](https://github.com/AksharP5/cohall/commit/f52da4d8c7b67d31e8496ea25b8206672aa31e8d))
* **cli:** let the relay owner answer and cancel tasks from the relay host ([#362](https://github.com/AksharP5/cohall/issues/362)) ([91a843c](https://github.com/AksharP5/cohall/commit/91a843c66c3271b471da21979b0ea1dae231221c))
* **cli:** make doctor report a worker that cannot run tasks ([#360](https://github.com/AksharP5/cohall/issues/360)) ([7b16db2](https://github.com/AksharP5/cohall/commit/7b16db26762674fcb93affe378fc6c0bf5b436ba))
* **cli:** make setup errors say what to do next ([#415](https://github.com/AksharP5/cohall/issues/415)) ([e89de6c](https://github.com/AksharP5/cohall/commit/e89de6c153fbaee97a0b6a55f8feccba39d5e8b4))
* **cli:** name devices after their hostname when configured before pairing ([#526](https://github.com/AksharP5/cohall/issues/526)) ([2f76f2b](https://github.com/AksharP5/cohall/commit/2f76f2b6cd1429a257923b9f6003c2aa90b3c2c0))
* **cli:** preserve custom agent skills during setup ([#585](https://github.com/AksharP5/cohall/issues/585)) ([80bfe38](https://github.com/AksharP5/cohall/commit/80bfe383c69d51e6b653d3ab4c9d8aaaf3523611))
* **cli:** preserve local config and command input ([#373](https://github.com/AksharP5/cohall/issues/373)) ([469cc0a](https://github.com/AksharP5/cohall/commit/469cc0ac5073586b29f7adc67e0ffdc4a0c7951b))
* **cli:** preserve new settings during relay verification ([#185](https://github.com/AksharP5/cohall/issues/185)) ([e0445e4](https://github.com/AksharP5/cohall/commit/e0445e4d19bfddcabd9f10a73466da948713c4b0))
* **cli:** prevent oversized files from bypassing input limits ([#160](https://github.com/AksharP5/cohall/issues/160)) ([c6ef1d1](https://github.com/AksharP5/cohall/commit/c6ef1d1b31454b3baf755944cd0c6ef7021594c3))
* **cli:** prompt for the pairing token when joining from a terminal ([#525](https://github.com/AksharP5/cohall/issues/525)) ([9805d5c](https://github.com/AksharP5/cohall/commit/9805d5c20c8b8d030830670b267257b8330519f5))
* **cli:** reject damaged text before sending a task or reply ([#657](https://github.com/AksharP5/cohall/issues/657)) ([def4eef](https://github.com/AksharP5/cohall/commit/def4eef8fd46d36a8e41ad5c8e3bac0a04062b57))
* **cli:** reject invalid relay health responses and flag unavailable bot gateways ([#464](https://github.com/AksharP5/cohall/issues/464)) ([4fdbf2d](https://github.com/AksharP5/cohall/commit/4fdbf2d0c4f93fee9c45071da5785ebcea8110ef))
* **cli:** reject invalid timeouts before sending work ([#70](https://github.com/AksharP5/cohall/issues/70)) ([bac67e9](https://github.com/AksharP5/cohall/commit/bac67e9a2dc8c9c460f2b5df7b882d098177c5ae))
* **cli:** reject repeated task workspace flags ([#314](https://github.com/AksharP5/cohall/issues/314)) ([25d9ee0](https://github.com/AksharP5/cohall/commit/25d9ee0ccc64ad85dc20acd1fe73f3440464299c))
* **cli:** report when interactive setup runs out of input ([#383](https://github.com/AksharP5/cohall/issues/383)) ([8b22f07](https://github.com/AksharP5/cohall/commit/8b22f074076ba085752fa3d6e94967e0a9f05da5))
* **cli:** retry versions once after a lost connection ([#552](https://github.com/AksharP5/cohall/issues/552)) ([9ee8447](https://github.com/AksharP5/cohall/commit/9ee844747c1fe1292763a2c772b6607924b75a7e))
* **cli:** say the relay is unreachable when a wait times out during an outage ([#353](https://github.com/AksharP5/cohall/issues/353)) ([0de7a2e](https://github.com/AksharP5/cohall/commit/0de7a2ee04d086c4ad843fdf0165149ada4a72a5))
* **cli:** show client-only, name, and token-file setup options in help ([#306](https://github.com/AksharP5/cohall/issues/306)) ([b8e43f4](https://github.com/AksharP5/cohall/commit/b8e43f42db648ce50e3d90fbee1fb11f95d3ed2c))
* **cli:** show prompt, context, and answer input options in help ([#332](https://github.com/AksharP5/cohall/issues/332)) ([33b84ba](https://github.com/AksharP5/cohall/commit/33b84bacb40dd7a7c0328fc90bf6f489d62035bf))
* **cli:** show the running relay version in cohall doctor ([#619](https://github.com/AksharP5/cohall/issues/619)) ([b781248](https://github.com/AksharP5/cohall/commit/b7812480630e50f5afdc7887607d601a99123d3d))
* **cli:** validate health replies before doctor sends credentials ([#614](https://github.com/AksharP5/cohall/issues/614)) ([dd67784](https://github.com/AksharP5/cohall/commit/dd67784cc62e42e15d476a52534201796de6722f))
* **config:** ignore invalid XDG directories ([#157](https://github.com/AksharP5/cohall/issues/157)) ([10e9acb](https://github.com/AksharP5/cohall/commit/10e9acbfdd2839e12b384467b568260c183a88ef))
* **config:** read a private configuration on a read-only filesystem ([#388](https://github.com/AksharP5/cohall/issues/388)) ([13377f9](https://github.com/AksharP5/cohall/commit/13377f9567153b057da66a2134cf886c373e695a))
* **config:** reject files as workspace roots ([#75](https://github.com/AksharP5/cohall/issues/75)) ([7b86305](https://github.com/AksharP5/cohall/commit/7b86305f36f68d264441c0d09fabbcbc23f457ae))
* **delegation:** keep child tasks out of blocked parent slots ([#80](https://github.com/AksharP5/cohall/issues/80)) ([5b1e891](https://github.com/AksharP5/cohall/commit/5b1e891244c913d752b98015a28f30d6dd9b237a))
* **delegation:** reject ambiguous bot targets across slash-separated names ([#503](https://github.com/AksharP5/cohall/issues/503)) ([7870e02](https://github.com/AksharP5/cohall/commit/7870e027266cc40ac59e95f595fd76dff7cd9e0b))
* **deps:** update bundled dependencies with known security problems ([#409](https://github.com/AksharP5/cohall/issues/409)) ([3d2a47b](https://github.com/AksharP5/cohall/commit/3d2a47b533808d944e2ba265a823f8080be81db1))
* **deps:** update packages with published advisories ([#77](https://github.com/AksharP5/cohall/issues/77)) ([10801c9](https://github.com/AksharP5/cohall/commit/10801c9bc620b61da73b33480628ece4e0d1b583))
* **device:** accept unchanged Windows workspaces and attachments on early Node 24 ([#611](https://github.com/AksharP5/cohall/issues/611)) ([94c1fb4](https://github.com/AksharP5/cohall/commit/94c1fb4c6ae1b55c45a4e8d7dbdccfd8f7cabdeb))
* **device:** acknowledge deadlines when providers fail after wake ([#472](https://github.com/AksharP5/cohall/issues/472)) ([d396de8](https://github.com/AksharP5/cohall/commit/d396de8ff6b3ce22a40ee57aa50fef1fcd8f130b))
* **device:** allow workspace names beginning with two dots ([#163](https://github.com/AksharP5/cohall/issues/163)) ([5764e37](https://github.com/AksharP5/cohall/commit/5764e37935502e861316c46b36b0e0db868a66c4))
* **device:** clean task files before cancellation completes ([#127](https://github.com/AksharP5/cohall/issues/127)) ([9c7910e](https://github.com/AksharP5/cohall/commit/9c7910e862851b2500602a5f0f1b60fa33f0e6a7))
* **device:** enforce bot reply deadlines and move receipt cleanup off the task path ([#462](https://github.com/AksharP5/cohall/issues/462)) ([7267e91](https://github.com/AksharP5/cohall/commit/7267e917fb3265cdf755971e9041a58527817077))
* **device:** keep a task's answer when its output files cannot be returned ([#343](https://github.com/AksharP5/cohall/issues/343)) ([08cdb63](https://github.com/AksharP5/cohall/commit/08cdb63a2292c07c6074a0751fc5d0205209a744))
* **device:** keep a task's answer when its temporary files cannot be removed ([#394](https://github.com/AksharP5/cohall/issues/394)) ([3373e45](https://github.com/AksharP5/cohall/commit/3373e45bae2eaaf4fa55f67f7d86bfcc27991826))
* **device:** keep local bot gateways reachable through proxy changes and restarts ([#461](https://github.com/AksharP5/cohall/issues/461)) ([8704553](https://github.com/AksharP5/cohall/commit/8704553addc4bded45338a8874b9a3e11fe8e1aa))
* **device:** keep tasks with attachments alive when the relay restarts at dispatch ([#358](https://github.com/AksharP5/cohall/issues/358)) ([c0d9c7a](https://github.com/AksharP5/cohall/commit/c0d9c7ab08602610f3e86cc522772da46f93b5e6))
* **device:** keep worker progress and questions working after client-only pairing ([#465](https://github.com/AksharP5/cohall/issues/465)) ([255fdbd](https://github.com/AksharP5/cohall/commit/255fdbd44881aae2be091c28eec83440c7068161))
* **device:** leave new tasks for the upgraded worker after reconnecting ([#602](https://github.com/AksharP5/cohall/issues/602)) ([a8604d5](https://github.com/AksharP5/cohall/commit/a8604d535315bda154844d08d5d67fd24d0ab2d5))
* **device:** log why the relay rejects the worker connection ([#267](https://github.com/AksharP5/cohall/issues/267)) ([5b9f224](https://github.com/AksharP5/cohall/commit/5b9f2249d95bb640958cc95d51cbd261706788dc))
* **device:** recheck workspace authorization before provider startup ([#187](https://github.com/AksharP5/cohall/issues/187)) ([67d124d](https://github.com/AksharP5/cohall/commit/67d124df176c12001b2a48a5677e28fc86263412))
* **device:** reconnect when relay connections stall ([#129](https://github.com/AksharP5/cohall/issues/129)) ([c734f1d](https://github.com/AksharP5/cohall/commit/c734f1dcee1f1aa55b6a8883ba61a19aa2e48c21))
* **device:** reconnect within seconds of the computer waking up ([#439](https://github.com/AksharP5/cohall/issues/439)) ([ea09fd1](https://github.com/AksharP5/cohall/commit/ea09fd165a000754985e4aa012dbeec0a6ef5186))
* **device:** recover Grok Bot tasks after VM resume ([#244](https://github.com/AksharP5/cohall/issues/244)) ([5f6e749](https://github.com/AksharP5/cohall/commit/5f6e74999150e52b2ef0d69b6f74066bf5c29588))
* **device:** reject attachment FIFOs without blocking ([#162](https://github.com/AksharP5/cohall/issues/162)) ([7eae2ca](https://github.com/AksharP5/cohall/commit/7eae2ca46d1dfbbb6fa91a0236d137b52dc0f9c3))
* **device:** reject queued work for disabled providers ([#152](https://github.com/AksharP5/cohall/issues/152)) ([baf441b](https://github.com/AksharP5/cohall/commit/baf441b9feae9398a34d72f0bb8d263ca9298ace))
* **device:** reject relative task workspaces ([#324](https://github.com/AksharP5/cohall/issues/324)) ([99b6808](https://github.com/AksharP5/cohall/commit/99b68087364eda44b6d26d87da83bf1bffcc28c9))
* **device:** report busy and idle changes without waiting for the next heartbeat ([#624](https://github.com/AksharP5/cohall/issues/624)) ([ad22120](https://github.com/AksharP5/cohall/commit/ad2212011ae784e48af7d696ba953ccf35d93e72))
* **device:** restart Cohall services launched through Node on Linux ([#617](https://github.com/AksharP5/cohall/issues/617)) ([2e86b1f](https://github.com/AksharP5/cohall/commit/2e86b1f706e581b4726feafa41f2ba777a06ee58))
* **device:** restore task status after reconnect ([#150](https://github.com/AksharP5/cohall/issues/150)) ([902c49a](https://github.com/AksharP5/cohall/commit/902c49ac626a6b5b606cfce4e0b6cc697c495266))
* **device:** retry relay switches without starting stopped workers ([#134](https://github.com/AksharP5/cohall/issues/134)) ([5a3817b](https://github.com/AksharP5/cohall/commit/5a3817b911f829a386fc11685f36f2abe3495c57))
* **device:** run settled work again when a restored relay reassigns it ([#392](https://github.com/AksharP5/cohall/issues/392)) ([dd911ae](https://github.com/AksharP5/cohall/commit/dd911ae2fa58f487908aac3192ce0141a818f107))
* **devices:** keep the live queue view working on large relays ([#660](https://github.com/AksharP5/cohall/issues/660)) ([edba077](https://github.com/AksharP5/cohall/commit/edba077de19643b64e14b59857e646a483ba9e01))
* **device:** stop coding providers before worker exit ([#119](https://github.com/AksharP5/cohall/issues/119)) ([5835dc5](https://github.com/AksharP5/cohall/commit/5835dc5223333836f18ad4251f7d8d0035538934))
* **device:** stop overdue work promptly after the device wakes from sleep ([#286](https://github.com/AksharP5/cohall/issues/286)) ([018a506](https://github.com/AksharP5/cohall/commit/018a506a222981c0b7ca4ea1a09819b6f57726b2))
* **device:** stop stalled gateway discovery during shutdown ([#233](https://github.com/AksharP5/cohall/issues/233)) ([c2b3edb](https://github.com/AksharP5/cohall/commit/c2b3edbfce6408e420762edd92f876e55741481a))
* **device:** use owner or worker credentials for task updates ([#479](https://github.com/AksharP5/cohall/issues/479)) ([9d507b4](https://github.com/AksharP5/cohall/commit/9d507b4b8e36d5c189c8f6229514b920c35b59df))
* **device:** wait for the Grok gateway after VM freezes ([#246](https://github.com/AksharP5/cohall/issues/246)) ([b4686d5](https://github.com/AksharP5/cohall/commit/b4686d575336cccb5baf4a7d9082615d8ea93945))
* **discovery:** read large device inventories through bounded pages ([#142](https://github.com/AksharP5/cohall/issues/142)) ([e02bf88](https://github.com/AksharP5/cohall/commit/e02bf884f3d7b139b70510feb5f323e5b76029ae))
* **doctor:** flag a device ID that does not match the worker credential ([#638](https://github.com/AksharP5/cohall/issues/638)) ([cbd2562](https://github.com/AksharP5/cohall/commit/cbd256254bc3005046e327f02b54d09047dc4a46))
* **doctor:** report failed device credential checks ([#547](https://github.com/AksharP5/cohall/issues/547)) ([17cecee](https://github.com/AksharP5/cohall/commit/17cecee7644aebd333f0253aa34cb138413ae918))
* **doctor:** report rejected client credentials ([#92](https://github.com/AksharP5/cohall/issues/92)) ([8744622](https://github.com/AksharP5/cohall/commit/87446220f84753d18b29d670dc5636c3036ac502))
* **doctor:** warn about unavailable gateways in automatic mode ([#146](https://github.com/AksharP5/cohall/issues/146)) ([44cbbdb](https://github.com/AksharP5/cohall/commit/44cbbdb1d4d7c4d1b4bff2d6f7015f2888c2c2eb))
* **grok:** keep bots reachable while their gateway or worker restarts ([#435](https://github.com/AksharP5/cohall/issues/435)) ([4f395df](https://github.com/AksharP5/cohall/commit/4f395df76006c92bef1c51c7fe2289dc0e725e14))
* **grok:** let cohall cancel free a bot that never answers ([#437](https://github.com/AksharP5/cohall/issues/437)) ([aafb470](https://github.com/AksharP5/cohall/commit/aafb470eb462e24283d3e705a2d6c35f24ab93fa))
* **grok:** reject non-file gateway discovery without blocking ([#183](https://github.com/AksharP5/cohall/issues/183)) ([41dc4aa](https://github.com/AksharP5/cohall/commit/41dc4aa59518fcf14f95499aa0a37c305fff7596))
* **grok:** say when the bot gateway file is not readable ([#438](https://github.com/AksharP5/cohall/issues/438)) ([0c25bca](https://github.com/AksharP5/cohall/commit/0c25bca8751fca91edee2fea5b90eef3df79e33e))
* harden relay dispatch, provider cancellation, service probes, and CLI bundling ([#385](https://github.com/AksharP5/cohall/issues/385)) ([cbd4b8e](https://github.com/AksharP5/cohall/commit/cbd4b8e3261ed95f2f29979718b8dd65a7f40831))
* **history:** keep recent task IDs visible on large handoffs ([#507](https://github.com/AksharP5/cohall/issues/507)) ([42bafb1](https://github.com/AksharP5/cohall/commit/42bafb1e412977691aaf0e9cbb60edc08647804a))
* **inbox:** let clients read past a full page of unanswered questions ([#625](https://github.com/AksharP5/cohall/issues/625)) ([ab81df4](https://github.com/AksharP5/cohall/commit/ab81df4baab5bc9cc666b4e38220cf8a58bfe01c))
* **mcp:** accept calls that omit arguments for tools without inputs ([#413](https://github.com/AksharP5/cohall/issues/413)) ([fad2a16](https://github.com/AksharP5/cohall/commit/fad2a164d48cb62824cc6a4b4382268071c54568))
* **mcp:** avoid repeated Windows file conflicts during diagnostics updates ([#499](https://github.com/AksharP5/cohall/issues/499)) ([426aa2f](https://github.com/AksharP5/cohall/commit/426aa2f7559ba41e824fd05b98c2beb52e7d2692))
* **mcp:** include the host handshake in the first diagnostics update ([#632](https://github.com/AksharP5/cohall/issues/632)) ([7e345c3](https://github.com/AksharP5/cohall/commit/7e345c31c9c71c6646b636944cfb05cdea7f7dcf))
* **mcp:** keep OpenCode waiting for delegated work past 60 seconds ([#296](https://github.com/AksharP5/cohall/issues/296)) ([e014f31](https://github.com/AksharP5/cohall/commit/e014f31f4290b5008a7f1fad1a030bd5f5847741))
* **mcp:** keep recording after temporary storage errors ([#181](https://github.com/AksharP5/cohall/issues/181)) ([49d4229](https://github.com/AksharP5/cohall/commit/49d422906c9bfb0ef9b6dc3b100c4dfa0d7dea20))
* **mcp:** keep thread context small enough for agent hosts to read inline ([#355](https://github.com/AksharP5/cohall/issues/355)) ([25971a8](https://github.com/AksharP5/cohall/commit/25971a8709c43f29ae7a3f8b261f9f884b019bd2))
* **mcp:** let Codex pass delegated task IDs to Cohall MCP ([#271](https://github.com/AksharP5/cohall/issues/271)) ([cf1d77a](https://github.com/AksharP5/cohall/commit/cf1d77a82722fe60ceb37534ab5566e49a397414))
* **mcp:** let Codex wait for delegated work past 5 minutes ([#298](https://github.com/AksharP5/cohall/issues/298)) ([c6dfc72](https://github.com/AksharP5/cohall/commit/c6dfc72236e31107254ae0ad93d12157ccbb9caf))
* **mcp:** point agents to their inbox when an acknowledgement fails ([#646](https://github.com/AksharP5/cohall/issues/646)) ([5ebcbd0](https://github.com/AksharP5/cohall/commit/5ebcbd0e39468b8555765576e357da5790050d27))
* **mcp:** preserve results when requester waits are cancelled ([#123](https://github.com/AksharP5/cohall/issues/123)) ([ef7ca4a](https://github.com/AksharP5/cohall/commit/ef7ca4a13eddf1418c64e56df9a4eabd991cb998))
* **mcp:** prune only verified launch records in private folders ([#610](https://github.com/AksharP5/cohall/issues/610)) ([7e7e344](https://github.com/AksharP5/cohall/commit/7e7e3448f4e755f37125450633ba0fbe86ccd4ca))
* **mcp:** resume host diagnostics after a Windows file lock clears ([#567](https://github.com/AksharP5/cohall/issues/567)) ([b83a0a9](https://github.com/AksharP5/cohall/commit/b83a0a97a8f025021eb44761e9db36b542f204b8))
* **mcp:** say why an ID or file name is refused ([#424](https://github.com/AksharP5/cohall/issues/424)) ([6d24fdb](https://github.com/AksharP5/cohall/commit/6d24fdbe1034c472185aaeeaa36c6c33acbc78b0))
* **mcp:** show where relative file paths point and why a file name is refused ([#422](https://github.com/AksharP5/cohall/issues/422)) ([06b8010](https://github.com/AksharP5/cohall/commit/06b801028106140d7a21db40f788328f34a21e2a))
* **mcp:** stop cancelled attachment downloads before writing ([#164](https://github.com/AksharP5/cohall/issues/164)) ([1b91dc4](https://github.com/AksharP5/cohall/commit/1b91dc453e44f72051729fe32787d33b1d275b4e))
* **mcp:** stop polling when the host disconnects ([#235](https://github.com/AksharP5/cohall/issues/235)) ([d0fe22a](https://github.com/AksharP5/cohall/commit/d0fe22a7a6071c9a09e8f1863bf62c04a0898e63))
* **mcp:** warn when upgrades need a connection restart ([#99](https://github.com/AksharP5/cohall/issues/99)) ([106e4a6](https://github.com/AksharP5/cohall/commit/106e4a645d0cf0814195ca8387cc45b2cb630c86))
* **opencode:** deliver long prompts in full ([#528](https://github.com/AksharP5/cohall/issues/528)) ([66ce03d](https://github.com/AksharP5/cohall/commit/66ce03d22aac9f8ef8c0204266868d6d034ec993))
* **opencode:** keep interrupted compactions from looking like completed work ([#484](https://github.com/AksharP5/cohall/issues/484)) ([01d7608](https://github.com/AksharP5/cohall/commit/01d7608d38f69814ab8eb1fddc0c79b74060eb66))
* **opencode:** stop reporting abandoned work as finished ([#529](https://github.com/AksharP5/cohall/issues/529)) ([1438f3b](https://github.com/AksharP5/cohall/commit/1438f3b2c3ea7795cf12fb88562d9ca96b0b6165))
* **opencode:** stop session lookup before releasing the worker ([#453](https://github.com/AksharP5/cohall/issues/453)) ([690017f](https://github.com/AksharP5/cohall/commit/690017f4a7da9ad69d94d32d390c6ac92371c920))
* **pairing:** keep the selected profile while setup waits for input ([#471](https://github.com/AksharP5/cohall/issues/471)) ([370a377](https://github.com/AksharP5/cohall/commit/370a377a0be55973ee2ce1dee476ba7027011458))
* **pairing:** reject an empty role list before creating a pairing ([#458](https://github.com/AksharP5/cohall/issues/458)) ([7935c70](https://github.com/AksharP5/cohall/commit/7935c707aa835939feb514627fbe047be7b8875e))
* **pairing:** track the source of worker requests ([#79](https://github.com/AksharP5/cohall/issues/79)) ([5f383c6](https://github.com/AksharP5/cohall/commit/5f383c6ec8c5068417fcb7bdd915aed4976e71dc))
* **pairing:** validate new profiles before creating directories ([#473](https://github.com/AksharP5/cohall/issues/473)) ([5f4bead](https://github.com/AksharP5/cohall/commit/5f4beadc9aecda421655dfe7fead3142ecbb76f7))
* **pairing:** validate settings and protect linked profiles before saving credentials ([#467](https://github.com/AksharP5/cohall/issues/467)) ([19f388d](https://github.com/AksharP5/cohall/commit/19f388d7a482d864418c917d05a960c0192b2d4d))
* **privacy:** keep malformed credentials and JSON out of diagnostics ([#593](https://github.com/AksharP5/cohall/issues/593)) ([679f72e](https://github.com/AksharP5/cohall/commit/679f72ec734d355b62e94d453a55248d5a7d1973))
* **protocol:** reject corrupt relay responses and attachments ([#372](https://github.com/AksharP5/cohall/issues/372)) ([027848f](https://github.com/AksharP5/cohall/commit/027848fb65a37e6a7b32368fd06f7aaa26c9b378))
* **provider:** finish cancellation before releasing the worker ([#74](https://github.com/AksharP5/cohall/issues/74)) ([a4ff068](https://github.com/AksharP5/cohall/commit/a4ff0684be9d1fbbc543d141537f2d0d5232559d))
* **provider:** keep OpenCode delegation reliable ([#60](https://github.com/AksharP5/cohall/issues/60)) ([ebc1980](https://github.com/AksharP5/cohall/commit/ebc19801969472e10aa44e44205117b7e6088d57))
* **provider:** keep tasks alive after oversized events ([#58](https://github.com/AksharP5/cohall/issues/58)) ([ac401a2](https://github.com/AksharP5/cohall/commit/ac401a2c471d3addd1bbbbd0ff97a452990f7e02))
* **provider:** pass OpenCode prompt before files ([#62](https://github.com/AksharP5/cohall/issues/62)) ([d4a7cd7](https://github.com/AksharP5/cohall/commit/d4a7cd713ef1fb450967c6e746bb221d7edaf5a0))
* **providers:** keep cancellation grace periods steady across clock changes ([#563](https://github.com/AksharP5/cohall/issues/563)) ([3d9938c](https://github.com/AksharP5/cohall/commit/3d9938c56d36c7d9fdbfaf81245c95117a53a1d7))
* **providers:** keep Claude Code results when it lists large denied writes ([#320](https://github.com/AksharP5/cohall/issues/320)) ([b5522b4](https://github.com/AksharP5/cohall/commit/b5522b4b24e0befb92259329c85a357c474d1fa2))
* **providers:** keep malformed CLI output out of task history ([#659](https://github.com/AksharP5/cohall/issues/659)) ([b499cb6](https://github.com/AksharP5/cohall/commit/b499cb60bd4c575169a8c7c7c329b614d7d24a32))
* **providers:** keep OpenCode's answer after it compacts a full context ([#411](https://github.com/AksharP5/cohall/issues/411)) ([b68f5da](https://github.com/AksharP5/cohall/commit/b68f5da6ffe336ec1997b8f5de5708f8d9511bed))
* **providers:** keep OpenCode's answer when its last step has no text ([#393](https://github.com/AksharP5/cohall/issues/393)) ([85418f2](https://github.com/AksharP5/cohall/commit/85418f204ea897cb009cbf7ead192b0c43bd249b))
* **providers:** keep recovered results within the byte limit ([#315](https://github.com/AksharP5/cohall/issues/315)) ([6a5dad0](https://github.com/AksharP5/cohall/commit/6a5dad036e0a71aef6a923f97666a980a392f0fd))
* **providers:** keep thread follow-ups working after the provider loses its session ([#292](https://github.com/AksharP5/cohall/issues/292)) ([2f78cc4](https://github.com/AksharP5/cohall/commit/2f78cc485c798d89b690713bb8e422b02b573b64))
* **providers:** keep valid answers when a session ID is empty ([#483](https://github.com/AksharP5/cohall/issues/483)) ([6782886](https://github.com/AksharP5/cohall/commit/67828863870e1f8c5baad5016382ffd7b78fe09d))
* **providers:** let Claude Code and OpenCode read and return task files ([#249](https://github.com/AksharP5/cohall/issues/249)) ([b41a8bc](https://github.com/AksharP5/cohall/commit/b41a8bc0029957d3fc7ad2f217e0b27d37a8eee9))
* **providers:** preserve answers and report failed turns ([#374](https://github.com/AksharP5/cohall/issues/374)) ([5f90a7f](https://github.com/AksharP5/cohall/commit/5f90a7fa3fc8268c6470332ee32e632f7c4bdd10))
* **providers:** preserve errors when prompt delivery fails ([#203](https://github.com/AksharP5/cohall/issues/203)) ([a56272a](https://github.com/AksharP5/cohall/commit/a56272a8103923ad2099efe3e93775981c675a16))
* **providers:** preserve helper commands when changing workspaces ([#188](https://github.com/AksharP5/cohall/issues/188)) ([6cde0b9](https://github.com/AksharP5/cohall/commit/6cde0b95d51f3f5a09e773019ea2a3f5ce3d47a7))
* **providers:** preserve multipart OpenCode answers ([#161](https://github.com/AksharP5/cohall/issues/161)) ([219c988](https://github.com/AksharP5/cohall/commit/219c988ccfd5b3725242da5cbcab1ac27da63cf2))
* **providers:** preserve relative config across workspaces ([#213](https://github.com/AksharP5/cohall/issues/213)) ([5119b62](https://github.com/AksharP5/cohall/commit/5119b62cb1efc31a77a19518c1d3790576b98532))
* **providers:** preserve the real error when a command fails ([#194](https://github.com/AksharP5/cohall/issues/194)) ([a58c44e](https://github.com/AksharP5/cohall/commit/a58c44e5a5f4185f75201242fb1f11732e4151bb))
* **providers:** read Claude Code results when verbose output is on ([#275](https://github.com/AksharP5/cohall/issues/275)) ([7b5092b](https://github.com/AksharP5/cohall/commit/7b5092b44037c50fdd8fd2e9b02191acfca7841f))
* **providers:** reject answers lost to event limits ([#122](https://github.com/AksharP5/cohall/issues/122)) ([5d2877b](https://github.com/AksharP5/cohall/commit/5d2877b07d3d4cc9db351a102c0a4e1145126efd))
* **providers:** report a termination signal when OpenCode exits silently ([#490](https://github.com/AksharP5/cohall/issues/490)) ([b253c62](https://github.com/AksharP5/cohall/commit/b253c627291bc2cf6cc2cbdd33e1103cda71d90e))
* **providers:** resolve runnable executables before changing workspaces ([#179](https://github.com/AksharP5/cohall/issues/179)) ([b62e806](https://github.com/AksharP5/cohall/commit/b62e8064868026c0958a9069e84cbf01d0f33131))
* **providers:** revalidate workspaces before OpenCode session lookup ([#379](https://github.com/AksharP5/cohall/issues/379)) ([9bbbe89](https://github.com/AksharP5/cohall/commit/9bbbe89c66a002ae9aa7673239c0d33daa8a3b76))
* **providers:** run OpenCode in the task workspace when the worker was started from a terminal ([#294](https://github.com/AksharP5/cohall/issues/294)) ([b0f1655](https://github.com/AksharP5/cohall/commit/b0f1655e41cef99355ee49a3024f4d4e3c028e7d))
* **providers:** say how a provider exited when its output does not explain the failure ([#406](https://github.com/AksharP5/cohall/issues/406)) ([2f83bf4](https://github.com/AksharP5/cohall/commit/2f83bf49ffc41c30d4f56f02d1d7f8236abe9529))
* **providers:** show Claude Code's own explanation when a task fails ([#322](https://github.com/AksharP5/cohall/issues/322)) ([912083e](https://github.com/AksharP5/cohall/commit/912083ea869bfe4cf3f00de70f9657168e6966c6))
* **providers:** show why a Codex turn failed ([#198](https://github.com/AksharP5/cohall/issues/198)) ([14b4df2](https://github.com/AksharP5/cohall/commit/14b4df241d3e091dba5924bbfff5d896739caf01))
* **providers:** stop OpenCode follow-ups from hanging when the workspace changes ([#300](https://github.com/AksharP5/cohall/issues/300)) ([e725951](https://github.com/AksharP5/cohall/commit/e725951a009fbd4b07f61f9febef310f02eecb30))
* **providers:** stop OpenCode shell commands when a task is cancelled ([#273](https://github.com/AksharP5/cohall/issues/273)) ([0b915c1](https://github.com/AksharP5/cohall/commit/0b915c1a10dd1696d6f85c2a1907e5c5699f92b4))
* **relay:** accept retried answers after a new question arrives ([#534](https://github.com/AksharP5/cohall/issues/534)) ([54f8406](https://github.com/AksharP5/cohall/commit/54f8406c7887fe33515db32e98c70b5f13388d12))
* **relay:** cancel task trees before notifying workers ([#477](https://github.com/AksharP5/cohall/issues/477)) ([b9b6b57](https://github.com/AksharP5/cohall/commit/b9b6b57ba9599a23440a1082bf85e7ea53dfe4b7))
* **relay:** change addresses while workers are connected ([#166](https://github.com/AksharP5/cohall/issues/166)) ([87c3baa](https://github.com/AksharP5/cohall/commit/87c3baa886bd887bb7aaf00d76bcea44e8cbe000))
* **relay:** check queue capacity when a thread switches providers ([#647](https://github.com/AksharP5/cohall/issues/647)) ([4ad3a8b](https://github.com/AksharP5/cohall/commit/4ad3a8b3c951376f47bf4a6c03ed9bfcec2541d2))
* **relay:** check the worker ID before changing relay addresses ([#640](https://github.com/AksharP5/cohall/issues/640)) ([a3c6bf2](https://github.com/AksharP5/cohall/commit/a3c6bf264180e9ed14f530f76638cf10f4c92143))
* **relay:** close pending connections when forgetting a device ([#448](https://github.com/AksharP5/cohall/issues/448)) ([c483bda](https://github.com/AksharP5/cohall/commit/c483bda13088e4581c17c3068f202bdc91525e9f))
* **relay:** deliver cancellations when a batch retries after storage failure ([#455](https://github.com/AksharP5/cohall/issues/455)) ([e9fbc22](https://github.com/AksharP5/cohall/commit/e9fbc22420549debeeaedec088e0d6dd798d82af))
* **relay:** discard authentication for closed sockets ([#378](https://github.com/AksharP5/cohall/issues/378)) ([8278681](https://github.com/AksharP5/cohall/commit/82786814d870a7a6f45850103ec2269f3ccb9fe6))
* **relay:** explain blocked requests instead of showing only the HTTP status ([#397](https://github.com/AksharP5/cohall/issues/397)) ([9eddf75](https://github.com/AksharP5/cohall/commit/9eddf75405e20eac7438a1de7ced5c8757e5dc78))
* **relay:** explain which devices block all-device upgrades ([#257](https://github.com/AksharP5/cohall/issues/257)) ([76c864f](https://github.com/AksharP5/cohall/commit/76c864f27df5ff378e83a0077180ae6b6808b702))
* **relay:** explain why an unfinished task cannot be acknowledged ([#341](https://github.com/AksharP5/cohall/issues/341)) ([da7e412](https://github.com/AksharP5/cohall/commit/da7e412a974c7b666c90a407a72cd4e380770247))
* **relay:** fail deadline tasks the worker stops a moment early ([#330](https://github.com/AksharP5/cohall/issues/330)) ([605cd77](https://github.com/AksharP5/cohall/commit/605cd77ef034c4428c915c87216d1fec5b128217))
* **relay:** isolate assignment failures across worker slots ([#487](https://github.com/AksharP5/cohall/issues/487)) ([1142f03](https://github.com/AksharP5/cohall/commit/1142f036a9c40681ac240321c37ea85f4c2ccd70))
* **relay:** isolate failed device connections ([#72](https://github.com/AksharP5/cohall/issues/72)) ([035868d](https://github.com/AksharP5/cohall/commit/035868d72fcf5894ff8dcf71407951522bf66d1c))
* **relay:** keep a worker busy when it reconnects mid-task ([#626](https://github.com/AksharP5/cohall/issues/626)) ([d60f791](https://github.com/AksharP5/cohall/commit/d60f791e90fd007f60e336507b7e99ba6dfc0c10))
* **relay:** keep delegated child tasks within their parent's deadline ([#277](https://github.com/AksharP5/cohall/issues/277)) ([8f14865](https://github.com/AksharP5/cohall/commit/8f14865195eedae69f46d9052f6e1829c44f44be))
* **relay:** keep follow-ups on the worker with the provider session ([#634](https://github.com/AksharP5/cohall/issues/634)) ([1613a84](https://github.com/AksharP5/cohall/commit/1613a84af8cc1edcf8ebb2a2464b47b888a52284))
* **relay:** keep nested work cancellable when history is pruned ([#456](https://github.com/AksharP5/cohall/issues/456)) ([5324754](https://github.com/AksharP5/cohall/commit/5324754214b381a7587b1fb15abfd60c1a7c6abc))
* **relay:** keep old progress notes from replacing a resumed task’s progress ([#630](https://github.com/AksharP5/cohall/issues/630)) ([39c00e4](https://github.com/AksharP5/cohall/commit/39c00e42c25784a05e6706461091be8d7569eefb))
* **relay:** keep one owner token across concurrent starts ([#377](https://github.com/AksharP5/cohall/issues/377)) ([a60a515](https://github.com/AksharP5/cohall/commit/a60a5153a509f0d9d593aacef56229d4a170611e))
* **relay:** keep relay backups to the three documented files ([#281](https://github.com/AksharP5/cohall/issues/281)) ([b4396a1](https://github.com/AksharP5/cohall/commit/b4396a1e059423a96bc26383583706283ef82149))
* **relay:** keep running work intact when a second relay starts ([#396](https://github.com/AksharP5/cohall/issues/396)) ([0af9e0d](https://github.com/AksharP5/cohall/commit/0af9e0d8c5424b68eefb98e679c9bb9db3afef65))
* **relay:** keep task dispatch and settlement in sync ([#371](https://github.com/AksharP5/cohall/issues/371)) ([7639342](https://github.com/AksharP5/cohall/commit/7639342739af96c634ca9b090c21e15cbaca28c1))
* **relay:** keep the newest message visible in long threads ([#654](https://github.com/AksharP5/cohall/issues/654)) ([8099a63](https://github.com/AksharP5/cohall/commit/8099a6305f76fa1e23a204465449c0c52d60080d))
* **relay:** keep thread follow-ups on the thread's provider ([#309](https://github.com/AksharP5/cohall/issues/309)) ([31d9229](https://github.com/AksharP5/cohall/commit/31d922967af51d85e71aa7c7bad2997a331b8910))
* **relay:** keep unfinished upgrades visible on fleets over 50 devices ([#557](https://github.com/AksharP5/cohall/issues/557)) ([60f470e](https://github.com/AksharP5/cohall/commit/60f470e5531ac3490d7fa885a6aca4c30a26c0f0))
* **relay:** keep untargeted thread follow-ups on the thread's device ([#262](https://github.com/AksharP5/cohall/issues/262)) ([0a86ec3](https://github.com/AksharP5/cohall/commit/0a86ec3b5602536b2f2e9c5822f52ada09627f6c))
* **relay:** keep usage available for all retained devices ([#159](https://github.com/AksharP5/cohall/issues/159)) ([a01b960](https://github.com/AksharP5/cohall/commit/a01b960437011148059871fb46d0fa14ab40361d))
* **relay:** leave shared folders untouched during setup ([#599](https://github.com/AksharP5/cohall/issues/599)) ([01f9099](https://github.com/AksharP5/cohall/commit/01f9099eb997e24d16307e744daeb6e323b5cb2e))
* **relay:** let a worker that lost its connection back in within seconds ([#434](https://github.com/AksharP5/cohall/issues/434)) ([8053d6f](https://github.com/AksharP5/cohall/commit/8053d6f7efd061b00161bc048ac1525a90207034))
* **relay:** let the owner forget a lost Grok Bot host with an unfinished request ([#347](https://github.com/AksharP5/cohall/issues/347)) ([fcb1e81](https://github.com/AksharP5/cohall/commit/fcb1e815956334a1b995d3461b1dfd711036cdcd))
* **relay:** let the owner forget a lost worker with cancelled work ([#337](https://github.com/AksharP5/cohall/issues/337)) ([6178504](https://github.com/AksharP5/cohall/commit/617850456aca902315901c80c260156342cd9059))
* **relay:** omit unused SQLite pages from backups ([#579](https://github.com/AksharP5/cohall/issues/579)) ([0473720](https://github.com/AksharP5/cohall/commit/0473720441fee6dfb3fe0b068222d0360f64523a))
* **relay:** prefer available workers over sleeping capability matches ([#642](https://github.com/AksharP5/cohall/issues/642)) ([b2edb4a](https://github.com/AksharP5/cohall/commit/b2edb4aa853adfa9a6279211c1959220aa215afc))
* **relay:** preserve active turns through reconnects ([#189](https://github.com/AksharP5/cohall/issues/189)) ([e399483](https://github.com/AksharP5/cohall/commit/e399483ec5297295a8e682967db1905fc3ce4f1e))
* **relay:** preserve Bot questions completed while offline ([#151](https://github.com/AksharP5/cohall/issues/151)) ([024a319](https://github.com/AksharP5/cohall/commit/024a3199a171506963ac888d06bfccbb2ff5a0f7))
* **relay:** prevent a second relay from resetting running tasks ([#449](https://github.com/AksharP5/cohall/issues/449)) ([78a5e47](https://github.com/AksharP5/cohall/commit/78a5e4753a928af41660b64d1286b51c4eb83253))
* **relay:** queue on a sleeping match when connected workers are full ([#645](https://github.com/AksharP5/cohall/issues/645)) ([1953251](https://github.com/AksharP5/cohall/commit/195325172c4fca751687e814394be86182a5593a))
* **relay:** reconcile uncertain assignments before sending more work ([#488](https://github.com/AksharP5/cohall/issues/488)) ([75ba9d9](https://github.com/AksharP5/cohall/commit/75ba9d9a8b95e207a262efa55906ba022f96bb9a))
* **relay:** reconnect after failed cancellation and upgrade sends ([#495](https://github.com/AksharP5/cohall/issues/495)) ([d3dc6eb](https://github.com/AksharP5/cohall/commit/d3dc6ebb31d422ea18e73570880e48c71c5bc9c6))
* **relay:** recover queued work after storage errors ([#224](https://github.com/AksharP5/cohall/issues/224)) ([582640b](https://github.com/AksharP5/cohall/commit/582640bac703ab9b321dfa8c168324e55de6e255))
* **relay:** reject untargeted follow-ups while the thread's device is offline ([#290](https://github.com/AksharP5/cohall/issues/290)) ([79a3514](https://github.com/AksharP5/cohall/commit/79a35143bffe16b2a12e43f3269c84e6b43c4377))
* **relay:** reject updates from closing connections ([#199](https://github.com/AksharP5/cohall/issues/199)) ([110645c](https://github.com/AksharP5/cohall/commit/110645cbad2e271fa6764f868ef6abe0885442c2))
* **relay:** release Bot slots after rejected questions ([#154](https://github.com/AksharP5/cohall/issues/154)) ([6714f25](https://github.com/AksharP5/cohall/commit/6714f25536df87aeaccf8cfa887fccbffc72ac0a))
* **relay:** require a matching workspace before automatic routing ([#594](https://github.com/AksharP5/cohall/issues/594)) ([957052a](https://github.com/AksharP5/cohall/commit/957052a87f2829351fdbbfe1a3077fa0f20320a2))
* **relay:** restart within seconds when a connected laptop is asleep ([#419](https://github.com/AksharP5/cohall/issues/419)) ([3708bec](https://github.com/AksharP5/cohall/commit/3708bec34c8b8e508a50378cd68a0d41a1b5f7a3))
* **relay:** resume the queue after a failed completion acknowledgement ([#498](https://github.com/AksharP5/cohall/issues/498)) ([59421fc](https://github.com/AksharP5/cohall/commit/59421fc80fad07fd336788675ae1b6a743d1cf48))
* **relay:** retain child replies until the parent finishes ([#591](https://github.com/AksharP5/cohall/issues/591)) ([facde8f](https://github.com/AksharP5/cohall/commit/facde8f46cdf0c5556c6405cb5ee893d351c9ff9))
* **relay:** retry saved upgrades after a temporary assignment failure ([#510](https://github.com/AksharP5/cohall/issues/510)) ([2c2fd9b](https://github.com/AksharP5/cohall/commit/2c2fd9b50cc162411985ca9bb07cf7cf3e2ece6e))
* **relay:** route provider-specific follow-ups to that provider's thread device ([#328](https://github.com/AksharP5/cohall/issues/328)) ([85e7670](https://github.com/AksharP5/cohall/commit/85e76707efaa69e225260c6dff2021d83838ba59))
* **relay:** route untargeted work to idle devices before busy ones ([#283](https://github.com/AksharP5/cohall/issues/283)) ([422799d](https://github.com/AksharP5/cohall/commit/422799dd7d52c08118f6449f7f75d3b3e361c04b))
* **relay:** route work using target workspace path rules ([#205](https://github.com/AksharP5/cohall/issues/205)) ([1c5b991](https://github.com/AksharP5/cohall/commit/1c5b991558e0354da07f476df872fae9538d0508))
* **relay:** send work to the active computer when the relay is restarting ([#527](https://github.com/AksharP5/cohall/issues/527)) ([66a5344](https://github.com/AksharP5/cohall/commit/66a534463b56ac6b84ffdc93bba1a25c86c3f90f))
* **relay:** settle undispatched clarification turns offline ([#313](https://github.com/AksharP5/cohall/issues/313)) ([9cc59d8](https://github.com/AksharP5/cohall/commit/9cc59d880426ed9286c007c0ccaa0a98fcccf0d7))
* **relay:** settle worker replies after history pruning ([#149](https://github.com/AksharP5/cohall/issues/149)) ([4bec2fd](https://github.com/AksharP5/cohall/commit/4bec2fd1e74873d0964bdf3bf15b8a9e9d03c1ea))
* **relay:** show available providers when the requested one is missing ([#592](https://github.com/AksharP5/cohall/issues/592)) ([2e6bbd0](https://github.com/AksharP5/cohall/commit/2e6bbd0cccadf891ca837531ad48126bb63b038d))
* **relay:** show invalid-request errors without the SchemaError wrapper ([#369](https://github.com/AksharP5/cohall/issues/369)) ([baab482](https://github.com/AksharP5/cohall/commit/baab482e5f5d9ea157935934a221b043f8b393ee))
* **relay:** spread back-to-back untargeted tasks across idle devices ([#304](https://github.com/AksharP5/cohall/issues/304)) ([cca2289](https://github.com/AksharP5/cohall/commit/cca2289003197c6ca650778b145274dd7a6911cf))
* **relay:** stop delegated child tasks when their parent is cancelled ([#288](https://github.com/AksharP5/cohall/issues/288)) ([06a3b1a](https://github.com/AksharP5/cohall/commit/06a3b1af07a9499ec2bb842f929bb32183a629fc))
* **relay:** stop held task waits from leaking memory ([#418](https://github.com/AksharP5/cohall/issues/418)) ([7fbc6a4](https://github.com/AksharP5/cohall/commit/7fbc6a4a977fe1c50defe59e368fc06ad5245164))
* **relay:** stop resending cancellations after an unmatched worker reply ([#454](https://github.com/AksharP5/cohall/issues/454)) ([d741a81](https://github.com/AksharP5/cohall/commit/d741a81025369d1d8677a4db33f967e2f6287821))
* **relay:** stop showing a device as online after it left during a full disk ([#423](https://github.com/AksharP5/cohall/issues/423)) ([4a3fa9c](https://github.com/AksharP5/cohall/commit/4a3fa9c05290a4337cff4ce24cbd4545bbe099b6))
* **relay:** use available workers when the preferred queue is full ([#637](https://github.com/AksharP5/cohall/issues/637)) ([6348494](https://github.com/AksharP5/cohall/commit/63484940f2541f02344658a7004dbc0e4b84cf66))
* **routing:** preserve follow-up targets across history pruning ([#478](https://github.com/AksharP5/cohall/issues/478)) ([e3f2c9f](https://github.com/AksharP5/cohall/commit/e3f2c9f70f4472601f836d0bdc3525957bf5e4a2))
* **service:** accept a Windows worker exiting during restart ([#480](https://github.com/AksharP5/cohall/issues/480)) ([2b4056b](https://github.com/AksharP5/cohall/commit/2b4056b34e6be61e5360ac0ef0d8f86feef6e17c))
* **service:** find providers under custom npm prefixes ([#178](https://github.com/AksharP5/cohall/issues/178)) ([fc71fe9](https://github.com/AksharP5/cohall/commit/fc71fe97bfbb2dd9ada54a01549d4f97a87f632b))
* **service:** honor the Linux user config directory ([#155](https://github.com/AksharP5/cohall/issues/155)) ([4d74a5e](https://github.com/AksharP5/cohall/commit/4d74a5edb591b7d197c2e26d70b83b06e82ff255))
* **service:** keep custom pnpm providers available ([#201](https://github.com/AksharP5/cohall/issues/201)) ([b9914a1](https://github.com/AksharP5/cohall/commit/b9914a1152df950c91848694dc712d7b61e39a53))
* **service:** keep fnm and Bun workers starting and upgrading ([#429](https://github.com/AksharP5/cohall/issues/429)) ([db3d0e0](https://github.com/AksharP5/cohall/commit/db3d0e016729e7883564a16f3f8bb7e6ecbde393))
* **service:** keep Linux workers running after a Node.js snap update ([#390](https://github.com/AksharP5/cohall/issues/390)) ([8b5b971](https://github.com/AksharP5/cohall/commit/8b5b97139586c9e7fe329846c72c4e20e94a343f))
* **service:** keep pnpm workers on the upgraded version ([#145](https://github.com/AksharP5/cohall/issues/145)) ([d72fc2c](https://github.com/AksharP5/cohall/commit/d72fc2cac0eadbb1991bdd848780f1a52b37b8a9))
* **service:** keep Windows workers available on battery ([#226](https://github.com/AksharP5/cohall/issues/226)) ([6c7ae16](https://github.com/AksharP5/cohall/commit/6c7ae16ec75f81d75a7afeb33a976fe5e28000b7))
* **service:** preserve working definitions after failed writes ([#222](https://github.com/AksharP5/cohall/issues/222)) ([ff83d57](https://github.com/AksharP5/cohall/commit/ff83d5799cdebb12ee82f5cfea18a5ac107b34c4))
* **service:** retain the configured file and Node runtime ([#73](https://github.com/AksharP5/cohall/issues/73)) ([9811d1b](https://github.com/AksharP5/cohall/commit/9811d1b83bc9e8249f7f514c200967e110f7befc))
* **service:** start Windows workers from paths with typographic apostrophes ([#391](https://github.com/AksharP5/cohall/issues/391)) ([0e697a4](https://github.com/AksharP5/cohall/commit/0e697a44082051c88920181ae11993b1171c489a))
* **service:** stop only the Windows scheduled task's own worker ([#460](https://github.com/AksharP5/cohall/issues/460)) ([9859477](https://github.com/AksharP5/cohall/commit/9859477ab2f1ff51f851ec603025a7fc704f6095))
* **service:** stop the old worker when Windows restarts the service ([#432](https://github.com/AksharP5/cohall/issues/432)) ([f6155dd](https://github.com/AksharP5/cohall/commit/f6155dd51dd2c555790bccac426ff41b5b08a9c2))
* **setup:** allow client joins with removed worker directories ([#176](https://github.com/AksharP5/cohall/issues/176)) ([c76e142](https://github.com/AksharP5/cohall/commit/c76e142a7e67755c5644043a229a1adc7ae3fbd1))
* **setup:** fail fast on bad providers and missing join workspaces ([#174](https://github.com/AksharP5/cohall/issues/174)) ([30e870a](https://github.com/AksharP5/cohall/commit/30e870afa8a90f1f94917d75545dd1bae291cd29))
* **setup:** keep the worker credential when repairing client access ([#265](https://github.com/AksharP5/cohall/issues/265)) ([8673caf](https://github.com/AksharP5/cohall/commit/8673caf2df9efcb4ace3df3eba4ed75d2e5d04a6))
* **setup:** preserve worker settings when repairing setup ([#153](https://github.com/AksharP5/cohall/issues/153)) ([9845f49](https://github.com/AksharP5/cohall/commit/9845f4982996c920e8f1aa3519264164d859f3bd))
* **setup:** reject device names the relay cannot register ([#184](https://github.com/AksharP5/cohall/issues/184)) ([21bc5b4](https://github.com/AksharP5/cohall/commit/21bc5b48b68612cf3e9cba5dc167447e1360b9ab))
* **setup:** require a workspace when setting up a device without a terminal ([#302](https://github.com/AksharP5/cohall/issues/302)) ([2af7fef](https://github.com/AksharP5/cohall/commit/2af7fefd62d7d906aa50e27730618c55472291d3))
* **setup:** unblock client repair and reject missing relays early ([#171](https://github.com/AksharP5/cohall/issues/171)) ([dbf2d0d](https://github.com/AksharP5/cohall/commit/dbf2d0d1c94297335325fe3657835cccf7f4bc3c))
* **tasks:** dispatch the original task after a submission retry ([#381](https://github.com/AksharP5/cohall/issues/381)) ([9227e37](https://github.com/AksharP5/cohall/commit/9227e376dcaaa549ddd18f8334a6033f80e36eed))
* **tasks:** finish offline deadlines and confirm cancellation ([#118](https://github.com/AksharP5/cohall/issues/118)) ([639d185](https://github.com/AksharP5/cohall/commit/639d185b41572eb8c67f5f59c6d6fdbceb77a357))
* **tasks:** honor wait timeouts through relay responses ([#126](https://github.com/AksharP5/cohall/issues/126)) ([7918a3c](https://github.com/AksharP5/cohall/commit/7918a3c96a3c5079f5389b09d7adcc5202e7108b))
* **tasks:** keep simultaneous follow-ups in submission order ([#195](https://github.com/AksharP5/cohall/issues/195)) ([5f6c487](https://github.com/AksharP5/cohall/commit/5f6c4875fa598ee3e8b2e632e84dab11d5387015))
* **tasks:** keep waiting for results through relay restarts ([#255](https://github.com/AksharP5/cohall/issues/255)) ([02bafb2](https://github.com/AksharP5/cohall/commit/02bafb2d809befd59fe1651ad9d75027e7ba17c9))
* **tasks:** preserve cancellation acknowledgements after reconnect ([#110](https://github.com/AksharP5/cohall/issues/110)) ([a5d503e](https://github.com/AksharP5/cohall/commit/a5d503e88a4a1585a595e2fea5ef1cf49e354c12))
* **tasks:** preserve continuity after reconnects ([#76](https://github.com/AksharP5/cohall/issues/76)) ([3b22717](https://github.com/AksharP5/cohall/commit/3b2271726316d6b6364fda3a8adbecaf69149342))
* **tasks:** prevent duplicate provider runs and preserve task state across retries ([#376](https://github.com/AksharP5/cohall/issues/376)) ([2653fa0](https://github.com/AksharP5/cohall/commit/2653fa05166f71ef56d77a15f198e718d01c2684))
* **tasks:** report the real status when a proxy cuts a wait short ([#425](https://github.com/AksharP5/cohall/issues/425)) ([5578b82](https://github.com/AksharP5/cohall/commit/5578b823d847652295794e381a5cdeadc22eb5d8))
* **tasks:** resolve Bot names with retry request IDs ([#204](https://github.com/AksharP5/cohall/issues/204)) ([f481a45](https://github.com/AksharP5/cohall/commit/f481a4519ee65a8be338ae7e2d04b165ed7df31d))
* **tasks:** return a finished task even if the computer's clock was set back ([#420](https://github.com/AksharP5/cohall/issues/420)) ([c97777b](https://github.com/AksharP5/cohall/commit/c97777bbe21f74519fb2b0e29d8d299fed8e156e))
* **tasks:** say that the task continues when a wait times out ([#412](https://github.com/AksharP5/cohall/issues/412)) ([ac019dd](https://github.com/AksharP5/cohall/commit/ac019ddd13af8be95db67f97d1b821be08976116))
* **upgrade:** apply fleet size and version checks consistently ([#457](https://github.com/AksharP5/cohall/issues/457)) ([c52d4ad](https://github.com/AksharP5/cohall/commit/c52d4ad5ba8ff0512c317e9ddabd6c69fb274fcb))
* **upgrade:** check installed version before recovering restarts ([#186](https://github.com/AksharP5/cohall/issues/186)) ([2bb1cc9](https://github.com/AksharP5/cohall/commit/2bb1cc9e79a9e38665499673b0b8d7c9baa3c523))
* **upgrade:** check latest releases with pending manual restarts ([#177](https://github.com/AksharP5/cohall/issues/177)) ([b7d98b0](https://github.com/AksharP5/cohall/commit/b7d98b0c7efa765824433e54588fb7da2d719e8e))
* **upgrade:** explain why a new release can return a 404 ([#445](https://github.com/AksharP5/cohall/issues/445)) ([70d8bf0](https://github.com/AksharP5/cohall/commit/70d8bf0fb9d6ba650cfb509298b09009f8fe34e9))
* **upgrade:** finish downloads when npm lists a release early ([#576](https://github.com/AksharP5/cohall/issues/576)) ([4d32200](https://github.com/AksharP5/cohall/commit/4d32200d0256ee0d68f7e862ba556f0d39d1206b))
* **upgrade:** install a newer release when an old restart record was left behind ([#405](https://github.com/AksharP5/cohall/issues/405)) ([0cf890a](https://github.com/AksharP5/cohall/commit/0cf890a9a0684890cc03c42de642f551dba6f0f8))
* **upgrade:** install newer releases after a failed service restart ([#318](https://github.com/AksharP5/cohall/issues/318)) ([4e09db3](https://github.com/AksharP5/cohall/commit/4e09db343b5da9a7acd5649d4b2d9f7a6a047374))
* **upgrade:** keep Cohall installed when a download stalls or is interrupted ([#427](https://github.com/AksharP5/cohall/issues/427)) ([6dedacb](https://github.com/AksharP5/cohall/commit/6dedacbb3209df4dc71ac1a1e83e98e888c42fb0))
* **upgrade:** keep pending restarts separate for each global installation ([#459](https://github.com/AksharP5/cohall/issues/459)) ([abb6895](https://github.com/AksharP5/cohall/commit/abb6895d5b3adb945daa4bf8ca98963106c910e3))
* **upgrade:** keep pnpm lookups out of project settings ([#230](https://github.com/AksharP5/cohall/issues/230)) ([4c1b048](https://github.com/AksharP5/cohall/commit/4c1b048fa545f6bc9620ab8ef0de1013690a46bf))
* **upgrade:** keep unfinished restarts when changing versions ([#141](https://github.com/AksharP5/cohall/issues/141)) ([32bebb0](https://github.com/AksharP5/cohall/commit/32bebb079cebb66c6731000f9e2c0764cc04f798))
* **upgrade:** let workers upgrade with Node.js in /usr/local or /opt, nvm or Bun ([#428](https://github.com/AksharP5/cohall/issues/428)) ([c075fa1](https://github.com/AksharP5/cohall/commit/c075fa16a7aa5970287da1904117207950327ab4))
* **upgrade:** preserve newer installations when latest is older ([#103](https://github.com/AksharP5/cohall/issues/103)) ([1932a6a](https://github.com/AksharP5/cohall/commit/1932a6a359f5481a0ba11f9b6368b46c85c48553))
* **upgrade:** preserve recovery state and resolve trusted tools ([#66](https://github.com/AksharP5/cohall/issues/66)) ([bccfb18](https://github.com/AksharP5/cohall/commit/bccfb18ccc278fdbc1caede52bdeb70f56d16d81))
* **upgrade:** preserve unfinished restarts and validate recovery ([#137](https://github.com/AksharP5/cohall/issues/137)) ([c5c7930](https://github.com/AksharP5/cohall/commit/c5c7930ee1943bc1dc6bc847ed648b8368a3d2e8))
* **upgrade:** refresh stale npm metadata before downloading a release ([#545](https://github.com/AksharP5/cohall/issues/545)) ([7ae6fea](https://github.com/AksharP5/cohall/commit/7ae6fea1a968a40a06b779081038c5b5d2ea5cee))
* **upgrade:** reject Windows tasks using a different installation ([#131](https://github.com/AksharP5/cohall/issues/131)) ([5c3987f](https://github.com/AksharP5/cohall/commit/5c3987f75ad3532788235c7195e120f65e75276f))
* **upgrade:** resolve latest once when a restart is pending ([#652](https://github.com/AksharP5/cohall/issues/652)) ([8caa618](https://github.com/AksharP5/cohall/commit/8caa61857a2e5a793c27f04c95909b3745d384ac))
* **upgrade:** resolve runnable commands and preserve root prefixes ([#196](https://github.com/AksharP5/cohall/issues/196)) ([cefbe66](https://github.com/AksharP5/cohall/commit/cefbe66b885fccdd86441ec57f4e1dc82112437a))
* **upgrade:** restart Linux workers once during all-device upgrades ([#251](https://github.com/AksharP5/cohall/issues/251)) ([469636d](https://github.com/AksharP5/cohall/commit/469636dd419a1b3d958fe6218974d946998e1217))
* **upgrade:** restore latest upgrades with npm 12 ([#214](https://github.com/AksharP5/cohall/issues/214)) ([6378625](https://github.com/AksharP5/cohall/commit/6378625473d9cf8845f58e9feba83ebf00358612))
* **upgrade:** retry missing release downloads before replacing Cohall ([#468](https://github.com/AksharP5/cohall/issues/468)) ([707110b](https://github.com/AksharP5/cohall/commit/707110b10ff4d508e6d99fca5a4209d1d8864dc0))
* **upgrade:** say when an upgraded worker is still running its old version ([#408](https://github.com/AksharP5/cohall/issues/408)) ([fb9981c](https://github.com/AksharP5/cohall/commit/fb9981c2a7d9b553837a0f77cf53d816e7fd59f1))
* **upgrades:** let active work finish before starting new tasks ([#486](https://github.com/AksharP5/cohall/issues/486)) ([312ec50](https://github.com/AksharP5/cohall/commit/312ec50f92d32cb7df73d906479b064ceb548006))
* **upgrade:** stop recording a successful worker restart as a failed upgrade ([#431](https://github.com/AksharP5/cohall/issues/431)) ([9bd29e5](https://github.com/AksharP5/cohall/commit/9bd29e598ecda0b8c46c940f09056bac515e2ed1))
* **upgrade:** stop saying a replaced upgrade never started ([#421](https://github.com/AksharP5/cohall/issues/421)) ([34bf9f5](https://github.com/AksharP5/cohall/commit/34bf9f5c661607b27c59d305a2c7fb5613e61a8c))
* **upgrade:** stop waiting upgrade requests from downgrading a device or blocking the fleet ([#404](https://github.com/AksharP5/cohall/issues/404)) ([4ad13a0](https://github.com/AksharP5/cohall/commit/4ad13a0c7073e9ad12aaa7bc80e00fe002a1a3a7))
* **upgrade:** support Homebrew managers with custom global prefixes ([#209](https://github.com/AksharP5/cohall/issues/209)) ([e826403](https://github.com/AksharP5/cohall/commit/e826403db21a9345a804b1929dea6769e648a2a3))
* **upgrade:** support npm from the Node.js snap ([#389](https://github.com/AksharP5/cohall/issues/389)) ([92f0d6f](https://github.com/AksharP5/cohall/commit/92f0d6ffb07fb216f5c0e3f4605d847cf327e036))
* **upgrade:** upgrade a worker beside a separately installed relay ([#430](https://github.com/AksharP5/cohall/issues/430)) ([38ebbf6](https://github.com/AksharP5/cohall/commit/38ebbf6f7439c292a92334108b9088827e46a146))
* **upgrade:** verify global installations before changing them ([#156](https://github.com/AksharP5/cohall/issues/156)) ([068e619](https://github.com/AksharP5/cohall/commit/068e619490173d1bbfcfbebcb218c8559ce61a2a))
* **windows:** launch providers, upgrades, and background workers reliably ([#78](https://github.com/AksharP5/cohall/issues/78)) ([6ccc4f8](https://github.com/AksharP5/cohall/commit/6ccc4f89550dcb22449d3035daa96af716c2558e))
* **worker:** keep Unicode replies and file warnings within 128 KiB ([#570](https://github.com/AksharP5/cohall/issues/570)) ([beb3063](https://github.com/AksharP5/cohall/commit/beb3063b61b342cf7ea5c6b1e67baf0e265a8d07))
* **worker:** report failed tasks and upgrades even without an error message ([#491](https://github.com/AksharP5/cohall/issues/491)) ([3166ffd](https://github.com/AksharP5/cohall/commit/3166ffda1a5c83127e33d13fc63be4f7e2d12e7e))
* **worker:** respect the relay's session after a restore ([#569](https://github.com/AksharP5/cohall/issues/569)) ([408336e](https://github.com/AksharP5/cohall/commit/408336e45bf3febf611bd4fb9ee85a5bd610ea4d))


### Performance Improvements

* **bot:** pick up saved replies without waiting for the next poll ([#514](https://github.com/AksharP5/cohall/issues/514)) ([ebaeb4e](https://github.com/AksharP5/cohall/commit/ebaeb4e7b485a827c875ba8998d51b821cca93d3))
* **bot:** skip repeated task file reads while waiting for a reply ([#658](https://github.com/AksharP5/cohall/issues/658)) ([143e383](https://github.com/AksharP5/cohall/commit/143e3831bd06fb4218d5ec9026e2e4737fe8b522))
* **bots:** return a bot's answer up to a second sooner ([#401](https://github.com/AksharP5/cohall/issues/401)) ([36b2adb](https://github.com/AksharP5/cohall/commit/36b2adbe23be215d74a4592c3abcb8ae1dfb7265))
* **bots:** skip computers with no bots or gateway warnings ([#656](https://github.com/AksharP5/cohall/issues/656)) ([87ceec4](https://github.com/AksharP5/cohall/commit/87ceec4d39e83c58c7cdb434776cc0520b1c15e5))
* **cli:** cut configuration startup by 26% ([#237](https://github.com/AksharP5/cohall/issues/237)) ([42d37eb](https://github.com/AksharP5/cohall/commit/42d37eb3d4b833b5fa7e0e23daee920a5107e785))
* **cli:** cut help and version startup by 94% ([#220](https://github.com/AksharP5/cohall/issues/220)) ([5b0a4ab](https://github.com/AksharP5/cohall/commit/5b0a4ab2e5e9c81f60f906e45475f0d4e2a8ba8b))
* **client:** fetch only the current turn when asking for input ([#520](https://github.com/AksharP5/cohall/issues/520)) ([6958566](https://github.com/AksharP5/cohall/commit/695856640aa07c3eb4e5a55de0ed6057bf162917))
* **client:** reuse relay connections for consecutive requests ([#627](https://github.com/AksharP5/cohall/issues/627)) ([e7a7029](https://github.com/AksharP5/cohall/commit/e7a7029b65ce0bc7d91bb1e44270f2e7612c6cd8))
* **client:** skip unrelated bots when resolving named targets ([#517](https://github.com/AksharP5/cohall/issues/517)) ([b3e269c](https://github.com/AksharP5/cohall/commit/b3e269cb78f01ae742b954f26eff6917159ffa83))
* **client:** sort device lists with one key per name ([#548](https://github.com/AksharP5/cohall/issues/548)) ([2e77feb](https://github.com/AksharP5/cohall/commit/2e77febf34a19d54add9eb940bdb4fa10e755489))
* **client:** stop echoing task inputs in CLI and MCP replies ([#512](https://github.com/AksharP5/cohall/issues/512)) ([2d39a1e](https://github.com/AksharP5/cohall/commit/2d39a1ef71024d18a3a72f347264ace85cc76728))
* **client:** verify access without downloading the entire device list ([#639](https://github.com/AksharP5/cohall/issues/639)) ([14b959b](https://github.com/AksharP5/cohall/commit/14b959b1000051455355a32ab8453fe37a29aac5))
* **cli:** install the skill without loading the relay client ([#612](https://github.com/AksharP5/cohall/issues/612)) ([ff05838](https://github.com/AksharP5/cohall/commit/ff058380af8e9d68fb378f40d5590a3980371d68))
* **cli:** print setup guides without loading the command runtime ([#466](https://github.com/AksharP5/cohall/issues/466)) ([f5955e4](https://github.com/AksharP5/cohall/commit/f5955e4da0b39cceff8781e985363d52dc711fd8))
* **cli:** start commands up to twice as fast and install a single package ([#398](https://github.com/AksharP5/cohall/issues/398)) ([aa21df9](https://github.com/AksharP5/cohall/commit/aa21df94d6592771bd4306e9e3d1ab44868c8c9b))
* **cli:** start local relay commands without loading the network client ([#587](https://github.com/AksharP5/cohall/issues/587)) ([85c4f94](https://github.com/AksharP5/cohall/commit/85c4f94db816581f56a7579316596405ddd2694f))
* **device:** reconnect workers within half a second of a relay restart ([#399](https://github.com/AksharP5/cohall/issues/399)) ([494a8f6](https://github.com/AksharP5/cohall/commit/494a8f6703d94717c20bccb4ddd3b05d7b5e6d57))
* **device:** skip duplicate heartbeats after unchanged bot discovery ([#463](https://github.com/AksharP5/cohall/issues/463)) ([9322927](https://github.com/AksharP5/cohall/commit/932292710651c651a6e7dc8028858b41bb13ade7))
* **device:** skip inventory downloads for direct targets ([#239](https://github.com/AksharP5/cohall/issues/239)) ([832a357](https://github.com/AksharP5/cohall/commit/832a357d3949ba0d0dfd82b09cf3454d467f40b6))
* **device:** skip unchanged bot rosters on regular heartbeats ([#504](https://github.com/AksharP5/cohall/issues/504)) ([eceec35](https://github.com/AksharP5/cohall/commit/eceec35f8bee59f176593cef462461002b62b40d))
* **discovery:** list 500 devices in two requests instead of 32 ([#629](https://github.com/AksharP5/cohall/issues/629)) ([e48bbf6](https://github.com/AksharP5/cohall/commit/e48bbf6a89094297d89e267e7c24b43aa7ac51ff))
* **discovery:** skip unused device details for versions and bot lookups ([#502](https://github.com/AksharP5/cohall/issues/502)) ([4bce1b7](https://github.com/AksharP5/cohall/commit/4bce1b77095f9f5f732f8d5f16e6627feba8a677))
* **doctor:** avoid fetching the first device page twice on older relays ([#641](https://github.com/AksharP5/cohall/issues/641)) ([0764b41](https://github.com/AksharP5/cohall/commit/0764b418d9fbab5167399244988481191a09ea5f))
* **doctor:** run local checks while waiting for the relay ([#549](https://github.com/AksharP5/cohall/issues/549)) ([f9f69fc](https://github.com/AksharP5/cohall/commit/f9f69fc162a3dce20e935b2e6f832b81df8dea77))
* **doctor:** skip bot rosters when checking the fleet ([#513](https://github.com/AksharP5/cohall/issues/513)) ([207b270](https://github.com/AksharP5/cohall/commit/207b27057af388d5d183f73e0c59be566dfc8e19))
* **doctor:** skip loading the MCP SDK without a client credential ([#649](https://github.com/AksharP5/cohall/issues/649)) ([a8e4998](https://github.com/AksharP5/cohall/commit/a8e499849002871532f0071a9f9471db5ce0fef4))
* **mcp:** keep bot rosters out of device discovery ([#541](https://github.com/AksharP5/cohall/issues/541)) ([fd79ae4](https://github.com/AksharP5/cohall/commit/fd79ae4cbe4df16a4624ea7a0831fdf2cdf360a6))
* **mcp:** spend less agent context on tool results ([#524](https://github.com/AksharP5/cohall/issues/524)) ([be099c9](https://github.com/AksharP5/cohall/commit/be099c914a7f40e4949c5f4a2078688ca3cfde5c))
* **protocol:** speed up validation of file attachments ([#540](https://github.com/AksharP5/cohall/issues/540)) ([bf6af40](https://github.com/AksharP5/cohall/commit/bf6af40b204641a619c785ddccdad7907d925d9b))
* **providers:** keep cancellation scans linear on busy hosts ([#575](https://github.com/AksharP5/cohall/issues/575)) ([ed55caa](https://github.com/AksharP5/cohall/commit/ed55caaa6ed8012088fe13967c030497df36c437))
* **providers:** read complete JSON events without copying each line ([#571](https://github.com/AksharP5/cohall/issues/571)) ([6e1916b](https://github.com/AksharP5/cohall/commit/6e1916b860e2c0996490c0e72d52deaa7728bcba))
* **relay:** avoid loading bot rosters for worker capability checks ([#519](https://github.com/AksharP5/cohall/issues/519)) ([c228d5a](https://github.com/AksharP5/cohall/commit/c228d5a673ea48f6d9a3bbf7cb08e16f1b708e8f))
* **relay:** avoid loading task inputs to validate questions and answers ([#521](https://github.com/AksharP5/cohall/issues/521)) ([30b32fb](https://github.com/AksharP5/cohall/commit/30b32fb3a64c1fa79d0be1597a70bdbc752a9026))
* **relay:** avoid loading task text to check device access ([#492](https://github.com/AksharP5/cohall/issues/492)) ([b5ec149](https://github.com/AksharP5/cohall/commit/b5ec149f05888c769150d27153ad7ab094fa2308))
* **relay:** avoid scanning retained history on every completion ([#533](https://github.com/AksharP5/cohall/issues/533)) ([9a1afb0](https://github.com/AksharP5/cohall/commit/9a1afb058ee3b76887e000d3fc1ea4dc3f83ef2b))
* **relay:** cancel tasks and report usage without scanning every task ([#400](https://github.com/AksharP5/cohall/issues/400)) ([c9206e0](https://github.com/AksharP5/cohall/commit/c9206e00d06cc247a9702dd240cc4ecae61b94ed))
* **relay:** check the target as part of each progress update ([#522](https://github.com/AksharP5/cohall/issues/522)) ([e8b190f](https://github.com/AksharP5/cohall/commit/e8b190ff3dc6d672d80d7ecd685de8cc0ca315ed))
* **relay:** count restricted usage without reading task contents ([#600](https://github.com/AksharP5/cohall/issues/600)) ([65c8253](https://github.com/AksharP5/cohall/commit/65c8253e3340e2259774b89b13881308f9821054))
* **relay:** cut completion persistence time by 88% ([#218](https://github.com/AksharP5/cohall/issues/218)) ([d5dea7d](https://github.com/AksharP5/cohall/commit/d5dea7d8cf9b80613286ac7ff24aa78af7b5d118))
* **relay:** cut inbox latency by 91% with 10k retained tasks ([#241](https://github.com/AksharP5/cohall/issues/241)) ([7fddc9a](https://github.com/AksharP5/cohall/commit/7fddc9a5e09c2390e929e7d17e35b9fc332c0eaa))
* **relay:** cut usage query time by 77% at 100,000 tasks ([#493](https://github.com/AksharP5/cohall/issues/493)) ([b1c45cc](https://github.com/AksharP5/cohall/commit/b1c45cc5ea25a48b9ad6050be00366ef16a32d25))
* **relay:** deliver queued tasks faster when busy workers reconnect ([#561](https://github.com/AksharP5/cohall/issues/561)) ([3d3ad10](https://github.com/AksharP5/cohall/commit/3d3ad10e5aa8789af43e7db76bb820b4c5b6d14c))
* **relay:** keep large prompts out of device and queue lookups ([#606](https://github.com/AksharP5/cohall/issues/606)) ([72d71a2](https://github.com/AksharP5/cohall/commit/72d71a239987e7ba28f7d147651549d71f3e11c2))
* **relay:** keep prompts and context out of status polling ([#505](https://github.com/AksharP5/cohall/issues/505)) ([2e388cd](https://github.com/AksharP5/cohall/commit/2e388cdc5e04e467cd4ad4695746fbfef8deea10))
* **relay:** keep upgrade history bounded and fast to list ([#565](https://github.com/AksharP5/cohall/issues/565)) ([72238ae](https://github.com/AksharP5/cohall/commit/72238ae995d356edfc12be95fcfc4dab2e681fee))
* **relay:** load only allowed workers for automatic routing ([#623](https://github.com/AksharP5/cohall/issues/623)) ([3559d2f](https://github.com/AksharP5/cohall/commit/3559d2fbdf7f91ef556f1a119e3fa7746d102a72))
* **relay:** look up a restricted thread without reading every prompt ([#590](https://github.com/AksharP5/cohall/issues/590)) ([f3911c9](https://github.com/AksharP5/cohall/commit/f3911c907711ad8ac117fc039e33e15b0946b633))
* **relay:** reuse bot rosters when routing tasks ([#631](https://github.com/AksharP5/cohall/issues/631)) ([073288f](https://github.com/AksharP5/cohall/commit/073288f3dffe4f154c8a7625e904b974febed045))
* **relay:** scan delegation prompts once across all devices ([#496](https://github.com/AksharP5/cohall/issues/496)) ([e38aa63](https://github.com/AksharP5/cohall/commit/e38aa630f7295e2fef6d34c082e5b9e8bf355a5a))
* **relay:** send task results and attachments directly over HTTP ([#538](https://github.com/AksharP5/cohall/issues/538)) ([cd77d4e](https://github.com/AksharP5/cohall/commit/cd77d4ef2aa4dccc4750f581d883fe5906069910))
* **relay:** skip ancestor task bodies when routing child tasks ([#497](https://github.com/AksharP5/cohall/issues/497)) ([6f71acc](https://github.com/AksharP5/cohall/commit/6f71acc769663df29c67c35baa74858e1be44f0d))
* **relay:** skip finished tasks when recovering after a restart ([#558](https://github.com/AksharP5/cohall/issues/558)) ([79dc541](https://github.com/AksharP5/cohall/commit/79dc541a44200f08ef62f7419cb1b4bf32c9ce70))
* **relay:** skip history downloads when routing follow-ups ([#475](https://github.com/AksharP5/cohall/issues/475)) ([aaa3608](https://github.com/AksharP5/cohall/commit/aaa3608a44399fa195e282450fd6d4b2d0a215f3))
* **relay:** skip prompt and result text when reading task traces ([#509](https://github.com/AksharP5/cohall/issues/509)) ([3ad2918](https://github.com/AksharP5/cohall/commit/3ad2918d5b840cdfad9607dcb122912035726880))
* **relay:** skip queued prompts for busy workers ([#485](https://github.com/AksharP5/cohall/issues/485)) ([352679c](https://github.com/AksharP5/cohall/commit/352679ca4adfcecd442a587d602014ce9d8e6b94))
* **relay:** skip rereading the full device after every heartbeat ([#506](https://github.com/AksharP5/cohall/issues/506)) ([82dac5d](https://github.com/AksharP5/cohall/commit/82dac5d9f54e86a69c6b391125845fcc1d063429))
* **relay:** skip unrelated device lookups when routing tasks ([#451](https://github.com/AksharP5/cohall/issues/451)) ([8d21aaa](https://github.com/AksharP5/cohall/commit/8d21aaaae5bd627d16e7be0e626d0e3c49197a76))
* **relay:** skip unrelated prompts when reading shared threads ([#604](https://github.com/AksharP5/cohall/issues/604)) ([1a2091b](https://github.com/AksharP5/cohall/commit/1a2091bb5249d36ac93cc0bb8816f3ced365141a))
* **relay:** skip unrelated workers when sending to a named target ([#653](https://github.com/AksharP5/cohall/issues/653)) ([a89144c](https://github.com/AksharP5/cohall/commit/a89144cdb45e04655a059e4dc85fe98c2387ac39))
* **relay:** speed up repeated bot lookups on large fleets ([#553](https://github.com/AksharP5/cohall/issues/553)) ([beb3960](https://github.com/AksharP5/cohall/commit/beb396035fe1b40dca3daa39b9f7cbd02fc8e359))
* **relay:** spread new coding tasks across equally matched workers ([#621](https://github.com/AksharP5/cohall/issues/621)) ([0065c9e](https://github.com/AksharP5/cohall/commit/0065c9ecc7caec298a62df4d5e54cfe9533f7ce0))
* **relay:** stop checking task status on every progress note ([#518](https://github.com/AksharP5/cohall/issues/518)) ([80ec122](https://github.com/AksharP5/cohall/commit/80ec1228e4c59332470b5be73e9f023380e658ab))
* **relay:** stop heartbeats and progress notes from waiting on the disk ([#523](https://github.com/AksharP5/cohall/issues/523)) ([36e3c5b](https://github.com/AksharP5/cohall/commit/36e3c5b59cc4edd1c3ee5eff8c78ce0754945008))
* **relay:** stop reading thread history when the response is full ([#494](https://github.com/AksharP5/cohall/issues/494)) ([0913f3d](https://github.com/AksharP5/cohall/commit/0913f3df8135e406259f150960830ee8ab22482b))
* **relay:** stop rereading task payloads on worker updates ([#572](https://github.com/AksharP5/cohall/issues/572)) ([04945d1](https://github.com/AksharP5/cohall/commit/04945d19063d6e7d7a97413045e9384ab4a310aa))
* **relay:** trim history once per batch of expired tasks ([#481](https://github.com/AksharP5/cohall/issues/481)) ([b9fa010](https://github.com/AksharP5/cohall/commit/b9fa0103fe71c27a300e077e3bfc07353efa935e))
* **relay:** trim task traces with an indexed cutoff ([#476](https://github.com/AksharP5/cohall/issues/476)) ([b474082](https://github.com/AksharP5/cohall/commit/b4740829d992c83a5e8332bacbb8594e8c6388c1))
* **tasks:** return a finished task to its caller within 100 ms ([#402](https://github.com/AksharP5/cohall/issues/402)) ([7c411f4](https://github.com/AksharP5/cohall/commit/7c411f4db2bc5cf5458fcdf8fc4174ad71577e40))
* **trace:** keep unrelated bot lists out of CLI and MCP results ([#537](https://github.com/AksharP5/cohall/issues/537)) ([0360d4f](https://github.com/AksharP5/cohall/commit/0360d4fab9ec8cc19c9346cff24b768bcc08ea6f))
* **trace:** show progress as soon as the worker reports it ([#482](https://github.com/AksharP5/cohall/issues/482)) ([d1a159c](https://github.com/AksharP5/cohall/commit/d1a159c64e7864999d2a05fccd2c62ed3fc675c1))
* **trace:** skip unchanged snapshots while following a task ([#515](https://github.com/AksharP5/cohall/issues/515)) ([6848188](https://github.com/AksharP5/cohall/commit/684818882726ca2a6a1aaf0910b18ae1d84fb064))
* **worker:** avoid exceptions for missing executables on PATH ([#574](https://github.com/AksharP5/cohall/issues/574)) ([d6b4116](https://github.com/AksharP5/cohall/commit/d6b4116805934def9d4293b377471258f949fbc0))
* **worker:** download both task attachments at once ([#556](https://github.com/AksharP5/cohall/issues/556)) ([3f05360](https://github.com/AksharP5/cohall/commit/3f053609c5ebf7f47425c879932db0c058342b2d))
* **worker:** encode completed task replies once before sending ([#566](https://github.com/AksharP5/cohall/issues/566)) ([5469b9f](https://github.com/AksharP5/cohall/commit/5469b9fea1dbe45f562e5587ad88cbd2b2ed6764))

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
