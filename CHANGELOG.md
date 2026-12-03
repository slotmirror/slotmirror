# Changelog

## [0.7.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.6.0...slotmirror-v0.7.0) (2026-12-03)


### Features

* **access:** check each route against an action catalog and let admins limit mcp to admins ([#84](https://github.com/slotmirror/slotmirror/issues/84)) ([ab46e24](https://github.com/slotmirror/slotmirror/commit/ab46e24bae31c35c617ec0c6e70187dfbced3afd))
* add operator alerts, comparison runs and a scenario suite ([#51](https://github.com/slotmirror/slotmirror/issues/51)) ([919408c](https://github.com/slotmirror/slotmirror/commit/919408cab9589d3028d57fdf2889ad449bb8d977))
* add public privacy page for each deployment ([a3454d7](https://github.com/slotmirror/slotmirror/commit/a3454d7151c5f7c7fe08e825326c650431a538d3))
* add sign-in provider limit, data jurisdiction and detail caps ([7811259](https://github.com/slotmirror/slotmirror/commit/7811259ae998afffca332a42ec755cf50f15cd8f))
* add worker with microsoft sign-in, accounts and admin pages ([01ab089](https://github.com/slotmirror/slotmirror/commit/01ab08978abcd56850410f3fa805594346c592cd))
* **alerts:** call an outside monitor from the hourly cron ([#69](https://github.com/slotmirror/slotmirror/issues/69)) ([408d11c](https://github.com/slotmirror/slotmirror/commit/408d11ca27b86fdf843d4d4e7d1e1240f7d93c55))
* ask to reconnect broken accounts, set the block title, filter by category ([31e32ba](https://github.com/slotmirror/slotmirror/commit/31e32ba40e842b81ad1968c11dca82c5e652fb24))
* **audit:** add activity page and real sync status ([78839df](https://github.com/slotmirror/slotmirror/commit/78839df7d23020a024948e39e7b4ae8f6b8e26bf))
* **audit:** add audit event table and 90-day retention ([15a5e4f](https://github.com/slotmirror/slotmirror/commit/15a5e4f1bcc4047fcddbefb0723c754a13f85c80))
* **audit:** record auth, account and rule events ([e099ac9](https://github.com/slotmirror/slotmirror/commit/e099ac99449ece0cf07a2c262106672bf4d6dcef))
* **audit:** record sync runs and failures ([fd4c774](https://github.com/slotmirror/slotmirror/commit/fd4c77423adf3aa71447b3741b6791cf5a11ae04))
* **consent:** frame the app consent as a step outside the app ([#100](https://github.com/slotmirror/slotmirror/issues/100)) ([435963a](https://github.com/slotmirror/slotmirror/commit/435963a2e202e95aec22f3beb59e08033e5772a7))
* **editor:** rebuild the rules editor with account working hours and a buffer per source ([#31](https://github.com/slotmirror/slotmirror/issues/31)) ([d3fc789](https://github.com/slotmirror/slotmirror/commit/d3fc78906fabdc0818dc1a568ab24956165978ff))
* **feeds:** add a private free/busy ics feed per user ([#18](https://github.com/slotmirror/slotmirror/issues/18)) ([6dfa738](https://github.com/slotmirror/slotmirror/commit/6dfa738a4a38390e41cf249ae0bd762625b96958))
* **google:** add google calendar through provider adapters ([ba302e0](https://github.com/slotmirror/slotmirror/commit/ba302e09907b386823169caea86afc4bd4b7fe26))
* load tests with simulated calendars, a source cache, and a view for many accounts ([272f1da](https://github.com/slotmirror/slotmirror/commit/272f1da9ddd3b424ee39d1423904dbc3fa18e08c))
* **mcp:** add a read-only MCP endpoint with personal API tokens ([#71](https://github.com/slotmirror/slotmirror/issues/71)) ([b6ad523](https://github.com/slotmirror/slotmirror/commit/b6ad523846feff617e8ce2df7789d15e35565706))
* **mcp:** add list_events for events across all source calendars ([#114](https://github.com/slotmirror/slotmirror/issues/114)) ([74bee96](https://github.com/slotmirror/slotmirror/commit/74bee96d2c914ed3665a8848e3f37fe2af747cc3))
* **mcp:** connect MCP clients with the user's sign-in over OAuth ([#76](https://github.com/slotmirror/slotmirror/issues/76)) ([0036d4e](https://github.com/slotmirror/slotmirror/commit/0036d4e47e319522eb6a3f9cd4e175f3ff997920))
* **node:** add the SQLite registry database ([#91](https://github.com/slotmirror/slotmirror/issues/91)) ([0785aa1](https://github.com/slotmirror/slotmirror/commit/0785aa1a61b1ae14e2abf447eb7611f89cad11d1))
* offboarding with SCIM, account deletion and shorter sessions ([05f504d](https://github.com/slotmirror/slotmirror/commit/05f504d9d3d10eaff899cec0cda6090f9fe48973))
* **offboarding:** keep each removal as a tombstone and show what is left ([#59](https://github.com/slotmirror/slotmirror/issues/59)) ([f537fec](https://github.com/slotmirror/slotmirror/commit/f537feccd9ddf6e59e27be1956b01a2ad776c0c0))
* **permissions:** stage 0 core with an operation catalog and permitkit ([#147](https://github.com/slotmirror/slotmirror/issues/147)) ([aeade44](https://github.com/slotmirror/slotmirror/commit/aeade440b5a32656c543ba5a5f29a6e56c8945e2))
* **rules:** add rule page with preview and manual run ([0646d31](https://github.com/slotmirror/slotmirror/commit/0646d3183b9accefe8c2a9a0311e74b1585303ee))
* **rules:** carry a category and tentative for all events of a source calendar ([#137](https://github.com/slotmirror/slotmirror/issues/137)) ([fdcf132](https://github.com/slotmirror/slotmirror/commit/fdcf13229520c89afe734de6a580eb4c87d483e2))
* **rules:** carry chosen source categories onto mirrored blocks ([#120](https://github.com/slotmirror/slotmirror/issues/120)) ([76c507b](https://github.com/slotmirror/slotmirror/commit/76c507bded5b973b38c99a2cf95d2554ba02e7ea))
* **rules:** copy titles of private events when a rule allows it ([#164](https://github.com/slotmirror/slotmirror/issues/164)) ([0f22670](https://github.com/slotmirror/slotmirror/commit/0f2267041a3cd4f62d9a623df4126b6475508658))
* **rules:** show carried copies from google as tentative in outlook ([#123](https://github.com/slotmirror/slotmirror/issues/123)) ([a9ddb6d](https://github.com/slotmirror/slotmirror/commit/a9ddb6d797952c20df4a3edd2f0e4f7df6ecef8b))
* **rules:** start new rules paused and add pause and turn-on ([26a85af](https://github.com/slotmirror/slotmirror/commit/26a85afed931436c23e4a129658267629918fa02))
* **scripts:** add a capacity probe for staged load runs ([#47](https://github.com/slotmirror/slotmirror/issues/47)) ([2a4c151](https://github.com/slotmirror/slotmirror/commit/2a4c1512cdc9a71000b21d9f18042c1c32215a57))
* **sync:** add an opt-in category list per direction ([#64](https://github.com/slotmirror/slotmirror/issues/64)) ([0a8f2da](https://github.com/slotmirror/slotmirror/commit/0a8f2dab4ba343737f0f1f8e218ef501eb658550))
* **sync:** add an optional origin note to mirrored blocks ([#32](https://github.com/slotmirror/slotmirror/issues/32)) ([20c0f55](https://github.com/slotmirror/slotmirror/commit/20c0f55b9ae8f2194890bf6e5d1552f1118ded92))
* **sync:** add sync planner with recurring-event test matrix ([932b307](https://github.com/slotmirror/slotmirror/commit/932b307e31f2323f4b250242a8f0882b682b5f33))
* **sync:** pause accounts that need reconnecting and show them on every page ([#16](https://github.com/slotmirror/slotmirror/issues/16)) ([eaa993a](https://github.com/slotmirror/slotmirror/commit/eaa993a91cdbcc47f4faa4ae5b8896b8d25e0205))
* **sync:** poll only calendars without push, and skip echoes of own writes ([dea62eb](https://github.com/slotmirror/slotmirror/commit/dea62eb0f62283efd389244f01cb3cc23e9cd5e8))
* **sync:** push notifications from Microsoft and Google ([fd6a8af](https://github.com/slotmirror/slotmirror/commit/fd6a8aff944135920040314f2d5810c355c86151))
* **sync:** remove blocks when a rule is deleted or an account is disconnected ([bbdcde9](https://github.com/slotmirror/slotmirror/commit/bbdcde9020fefb8612978710bdd987bd0f2c6f1c))
* **sync:** run rules in the target account's durable object ([21ae2b2](https://github.com/slotmirror/slotmirror/commit/21ae2b2d602da012b5ac7c16ab866f9ab284765f))
* **telemetry:** log structured events with a request id through a runtime port ([#102](https://github.com/slotmirror/slotmirror/issues/102)) ([8561839](https://github.com/slotmirror/slotmirror/commit/8561839710193b493734ccb832c267837fc0a760))
* **ui:** add account colours and a configurable block colour per direction ([73724fc](https://github.com/slotmirror/slotmirror/commit/73724fc711c2882e3a27e8585677041a4b3b4707))
* **ui:** choose several source calendars per account ([b317d22](https://github.com/slotmirror/slotmirror/commit/b317d22d71bfeae01f9d4228d6b366aaf625212c))
* **ui:** edit a source card without page reloads ([c2d8119](https://github.com/slotmirror/slotmirror/commit/c2d8119e9285d3885cd1387d3dcdb87fbeb1b534))
* **ui:** first steps and a quick start for new users ([933516c](https://github.com/slotmirror/slotmirror/commit/933516c8a47c289282e2f745ae554d348d84be9d))
* **ui:** keep the overview next to the editor and remove blocks in the background ([4e863f2](https://github.com/slotmirror/slotmirror/commit/4e863f25b0a5c1690a6edcfae4f9fa645b523521))
* **ui:** let users rename accounts ([052dc82](https://github.com/slotmirror/slotmirror/commit/052dc82354d00eb9de918010c680f73475e27bb8))
* **ui:** local times, quieter disconnect with confirmation, rules on the home page ([4d46791](https://github.com/slotmirror/slotmirror/commit/4d4679142b352066817a8c2baef578fd639c3b16))
* **ui:** move the navigation into a sidebar and fix the setup traps ([#52](https://github.com/slotmirror/slotmirror/issues/52)) ([6179db2](https://github.com/slotmirror/slotmirror/commit/6179db2d8f9b9c6b4431aeb2592012f2e695984a))
* **ui:** open the account settings inline instead of as a popup ([#68](https://github.com/slotmirror/slotmirror/issues/68)) ([d55ca6c](https://github.com/slotmirror/slotmirror/commit/d55ca6c0a505727c5cebfcbea256f0a29ca07951))
* **ui:** redesign the app pages and serve them at the root ([#112](https://github.com/slotmirror/slotmirror/issues/112)) ([683537c](https://github.com/slotmirror/slotmirror/commit/683537c94d604f0d0f4f5fd39a4c776dfd23bc25))
* **ui:** replace the rule list with a calendar editor ([9ac1d60](https://github.com/slotmirror/slotmirror/commit/9ac1d609df41680edde9f18886f698e4e5e6804f))
* **ui:** save all editor changes with one button for the page ([46c987e](https://github.com/slotmirror/slotmirror/commit/46c987efb08f71fac59f0ebbe707a4bceb0db9c8))
* **ui:** settings for all calendars, phone layout, one page width ([335f896](https://github.com/slotmirror/slotmirror/commit/335f896b3334b3597b5dad964a42e90f02d492ac))
* **ui:** show the build version in the footer ([#39](https://github.com/slotmirror/slotmirror/issues/39)) ([799dead](https://github.com/slotmirror/slotmirror/commit/799dead08bd13ffa12f6e1d3c286bf742a7ac125))
* **waitlist:** add a waitlist worker and a website form with double opt-in ([#38](https://github.com/slotmirror/slotmirror/issues/38)) ([8cd8815](https://github.com/slotmirror/slotmirror/commit/8cd88151777f3f7c5f403e2856f1728ed1e16ab1))
* **website:** add an Astro and Starlight site with docs, guides and changelog ([6187242](https://github.com/slotmirror/slotmirror/commit/61872427cf6baa431881484589fe2a7f16dfe423))
* **website:** add an imprint and a privacy notice for slotmirror.com ([#93](https://github.com/slotmirror/slotmirror/issues/93)) ([2e9f867](https://github.com/slotmirror/slotmirror/commit/2e9f867d5041955729ba6fe9ca7c84d9e0b25c24))
* **website:** add german versions of the guides ([#77](https://github.com/slotmirror/slotmirror/issues/77)) ([dcef44f](https://github.com/slotmirror/slotmirror/commit/dcef44f42ea690028948e846f243aa071865356c))
* **website:** add the visitor country to analytics ([#148](https://github.com/slotmirror/slotmirror/issues/148)) ([4e2003e](https://github.com/slotmirror/slotmirror/commit/4e2003efd3fb3ef058f8297c0735d4037523cd16))
* **website:** build the home page from the c2 design ([df96d6f](https://github.com/slotmirror/slotmirror/commit/df96d6f8d9cd639af74ffc41d55487ebc092a60c))
* **website:** let the demo move the meeting in every calendar ([67b3f13](https://github.com/slotmirror/slotmirror/commit/67b3f1354b4e01ea1ce1b0a5e4f249f5a972ef6a))
* **website:** rank the home page call to action and drop the unmeasured speed claim ([#46](https://github.com/slotmirror/slotmirror/issues/46)) ([ff06633](https://github.com/slotmirror/slotmirror/commit/ff0663302e395ade6f2c6634a1a47c55b79ec858))
* **website:** rebuild the home page around trust, setup effort and the waitlist ([#101](https://github.com/slotmirror/slotmirror/issues/101)) ([5f154f3](https://github.com/slotmirror/slotmirror/commit/5f154f308e6613fa020c1daf2b068db2a2e2a4ad))
* **website:** redesign the home page around a live demo and showcase cards ([#92](https://github.com/slotmirror/slotmirror/issues/92)) ([ebb2623](https://github.com/slotmirror/slotmirror/commit/ebb2623b21f8d804aea11120c464f9483841e07e))
* **website:** serve the website from Cloudflare and measure it with cookieless PostHog ([#37](https://github.com/slotmirror/slotmirror/issues/37)) ([b2f8b56](https://github.com/slotmirror/slotmirror/commit/b2f8b56105348f9a6d0f02eb05a856daa254ea5c))
* **website:** show the colours in the editor screenshot and the docs link on phones ([cf8a6e5](https://github.com/slotmirror/slotmirror/commit/cf8a6e536acc5cd2e59233387b91ce05caf16e5d))


### Bug fixes

* **audit:** record failed manual runs, not only alarm runs ([a94f2cb](https://github.com/slotmirror/slotmirror/commit/a94f2cb425ba9ecc714594c04037033c8f8de05a))
* **auth:** redirect after sign-out when the body cannot be read ([#116](https://github.com/slotmirror/slotmirror/issues/116)) ([652f769](https://github.com/slotmirror/slotmirror/commit/652f769532e0e7d087e65e9b98ba09b7f2f4d4b7))
* **calendars:** skip a calendar that does not fit the schema and read every page ([#99](https://github.com/slotmirror/slotmirror/issues/99)) ([945ca93](https://github.com/slotmirror/slotmirror/commit/945ca93d8431039de1f9e5acbe2a3af5b74e1e18))
* **compare:** stop a comparison when its owner no longer has access ([#63](https://github.com/slotmirror/slotmirror/issues/63)) ([2a428b7](https://github.com/slotmirror/slotmirror/commit/2a428b7e624969ce14208ef8d32fce30882df1f4))
* **config:** keep dashboard settings across deploys ([#40](https://github.com/slotmirror/slotmirror/issues/40)) ([2e9f347](https://github.com/slotmirror/slotmirror/commit/2e9f347ab52ff863bd520a8c9ed6bb5ee3c957af))
* **consent:** add the language switch to the consent page ([#117](https://github.com/slotmirror/slotmirror/issues/117)) ([30be104](https://github.com/slotmirror/slotmirror/commit/30be1040eab9b6785780fc95b50410b61fadab3f))
* **editor:** let users turn a direction off when the target is read-only ([#24](https://github.com/slotmirror/slotmirror/issues/24)) ([15a5b4e](https://github.com/slotmirror/slotmirror/commit/15a5b4e4d801fb118c7842a96e1d00a639b7eecf))
* **editor:** re-create lost group rules and survive concurrent saves ([#27](https://github.com/slotmirror/slotmirror/issues/27)) ([037376c](https://github.com/slotmirror/slotmirror/commit/037376cf8bbb165caa5e527b6d0d93dfad5ba6e7))
* **editor:** save all changes or none, and fix stale status, names and copy ([#28](https://github.com/slotmirror/slotmirror/issues/28)) ([8feec37](https://github.com/slotmirror/slotmirror/commit/8feec371503db763efbc1ef3220b1740551f6340))
* **editor:** save settings in one batch and queue trims once per account ([#30](https://github.com/slotmirror/slotmirror/issues/30)) ([f45647e](https://github.com/slotmirror/slotmirror/commit/f45647e8c124c49ec105cd4788819810a5b592da))
* **graph:** accept a calendar whose owner is null ([#97](https://github.com/slotmirror/slotmirror/issues/97)) ([af06cb9](https://github.com/slotmirror/slotmirror/commit/af06cb9e9b96fad7475f55fc50e2403fdc90b468))
* **log:** log why listing calendars failed inside the account instance ([#96](https://github.com/slotmirror/slotmirror/issues/96)) ([96a464c](https://github.com/slotmirror/slotmirror/commit/96a464c0c99a2c705b4efb5211892043d736f196))
* **log:** name the code and path of a schema error in error logs ([#95](https://github.com/slotmirror/slotmirror/issues/95)) ([c55c012](https://github.com/slotmirror/slotmirror/commit/c55c0127c006b7cfdd7ae091f742f4ece8ed1907))
* **logs:** keep provider error descriptions out of logs ([#29](https://github.com/slotmirror/slotmirror/issues/29)) ([6352ab3](https://github.com/slotmirror/slotmirror/commit/6352ab3c33da823ac5d21cceceffb59bcba9d63c))
* **mirroring:** name the all-events row of a calendar that is no longer a source ([#139](https://github.com/slotmirror/slotmirror/issues/139)) ([32adbd6](https://github.com/slotmirror/slotmirror/commit/32adbd6d67c8b4ebee505187172028351122c0de))
* **release:** ignore release-please files in oxfmt and read the version in tests ([#86](https://github.com/slotmirror/slotmirror/issues/86)) ([679cdba](https://github.com/slotmirror/slotmirror/commit/679cdbaa38c61aa616b396ebf28dc042e8400e55))
* **rules:** offer only own calendars as targets and allow a 365-day window ([0f0d189](https://github.com/slotmirror/slotmirror/commit/0f0d189b2bce6bae3c77ebe60174d0e8fdae6017))
* **session:** accept only the spelling of a signature that signPayload writes ([#157](https://github.com/slotmirror/slotmirror/issues/157)) ([75702dd](https://github.com/slotmirror/slotmirror/commit/75702dd5150fa14b640712936b4c2695db894775))
* **settings:** keep each rule's private mark when the switch is off ([#113](https://github.com/slotmirror/slotmirror/issues/113)) ([48ff7b1](https://github.com/slotmirror/slotmirror/commit/48ff7b1f4910ffabded4a24feb7ebf0bc340b9b7))
* **sync:** back off failed removals and respect retry-after ([#20](https://github.com/slotmirror/slotmirror/issues/20)) ([137914c](https://github.com/slotmirror/slotmirror/commit/137914c29473c8019c996fabc74351c08398a3ba))
* **sync:** check graph notifications in an alarm, after the write that caused them ([#10](https://github.com/slotmirror/slotmirror/issues/10)) ([9eb1324](https://github.com/slotmirror/slotmirror/commit/9eb1324d844e51c7a21d3ea10edbec4bb42f1020))
* **sync:** keep queued removals and rules when the queue changes during a run ([#5](https://github.com/slotmirror/slotmirror/issues/5)) ([d9c56da](https://github.com/slotmirror/slotmirror/commit/d9c56da8d11a66463597c85c5b201d0b637a2fe7))
* **sync:** keep retrying removals of a retiring account ([#26](https://github.com/slotmirror/slotmirror/issues/26)) ([05e9d24](https://github.com/slotmirror/slotmirror/commit/05e9d24c9f235059fddb06adab4bfb3815c48434))
* **sync:** keep the cron loop, google all-day changes and follower rules working ([#21](https://github.com/slotmirror/slotmirror/issues/21)) ([8fb7d54](https://github.com/slotmirror/slotmirror/commit/8fb7d547bb7ada3c53e2bb6ab6f115b01f696cf9))
* **sync:** let each rule manage only its own blocks ([c783406](https://github.com/slotmirror/slotmirror/commit/c7834060e966c49b5f401aef7afe66415c7fb5f5))
* **sync:** remove blocks beyond a lowered days-ahead window ([#25](https://github.com/slotmirror/slotmirror/issues/25)) ([7285b78](https://github.com/slotmirror/slotmirror/commit/7285b78c2bad5c89c1e68c151b01b1e2b739db4d))
* **sync:** retry failed sync requests and compare google echoes with the notification time ([#15](https://github.com/slotmirror/slotmirror/issues/15)) ([3b71dfa](https://github.com/slotmirror/slotmirror/commit/3b71dfa593afdc233b32d4c8f471814a504a14f6))
* **sync:** run a full cycle again for changes that arrive during a cycle ([#19](https://github.com/slotmirror/slotmirror/issues/19)) ([b460d66](https://github.com/slotmirror/slotmirror/commit/b460d66dea62b190331097b813c6b3198d4bf1aa))
* **sync:** run one provider call per mailbox at a time ([696432c](https://github.com/slotmirror/slotmirror/commit/696432cff1e59de863e2edf4b323fffb52ca6cd1))
* **sync:** run one rule per alarm ([d716ce2](https://github.com/slotmirror/slotmirror/commit/d716ce28fcfe51e3453670728d1baad02fe80b42))
* **sync:** skip google notifications about blocks this deployment wrote ([#8](https://github.com/slotmirror/slotmirror/issues/8)) ([8e391a9](https://github.com/slotmirror/slotmirror/commit/8e391a9f5f7b250fe6cf5776b78089dc3f95914d)), closes [#7](https://github.com/slotmirror/slotmirror/issues/7)
* **sync:** stop re-creating all-day blocks at the window edges ([#23](https://github.com/slotmirror/slotmirror/issues/23)) ([a15afff](https://github.com/slotmirror/slotmirror/commit/a15affff3714e313019a32dc1fd22f13cfd883b8))
* **sync:** wait for retry-after when a provider throttles ([f4c272a](https://github.com/slotmirror/slotmirror/commit/f4c272a0c8c175b456ef1c8a44a7ef15372af714))
* **sync:** write one block where several rules would write equal ones ([#4](https://github.com/slotmirror/slotmirror/issues/4)) ([0874f50](https://github.com/slotmirror/slotmirror/commit/0874f50d1dedf0e970d256d73d701d38b47f257d))
* **ui:** align the account menu with the avatar at every width ([#13](https://github.com/slotmirror/slotmirror/issues/13)) ([5dc628d](https://github.com/slotmirror/slotmirror/commit/5dc628d4d80fd70e866fd6200e00d642de87947c))
* **ui:** check every source calendar of a direction with real events ([86eb01e](https://github.com/slotmirror/slotmirror/commit/86eb01e23527e7477f27e81f8f3a249df55755b8))
* **ui:** clear the block colour on reset and show the google colour in the example ([618306d](https://github.com/slotmirror/slotmirror/commit/618306db305a79fe3f92a0c3f338f32b808e0679))
* **ui:** explain the sync settings and show them as switches ([416ca70](https://github.com/slotmirror/slotmirror/commit/416ca7097478277f04c2e35bd92183abd44a685a))
* **ui:** keep account names whole in the rules overview ([#67](https://github.com/slotmirror/slotmirror/issues/67)) ([01b2c24](https://github.com/slotmirror/slotmirror/commit/01b2c245f37adf800dab14ced8a2dfdef4e1d17b))
* **ui:** keep assigned account colours when another account gets a chosen colour ([e3b1257](https://github.com/slotmirror/slotmirror/commit/e3b12573e1e4a3cf98e3c30adacdd2a6cc19c42b))
* **ui:** keep the sidebar on the privacy page for a signed-in user ([#65](https://github.com/slotmirror/slotmirror/issues/65)) ([6d83734](https://github.com/slotmirror/slotmirror/commit/6d83734f9334630285fdf119e7ee86ce2a646666))
* **ui:** let the frame fill the window and dock the panel at its edge ([#122](https://github.com/slotmirror/slotmirror/issues/122)) ([8bbae8f](https://github.com/slotmirror/slotmirror/commit/8bbae8f305d8598b593d799d6aca013222ad05e3))
* **ui:** plain words for the inline check, and keep the chosen button readable on hover ([a999fa3](https://github.com/slotmirror/slotmirror/commit/a999fa3e4ab8bbdf7974158c1499d13b1ee87d0b))
* **ui:** send a doctype so that browsers use standards mode ([ae915eb](https://github.com/slotmirror/slotmirror/commit/ae915ebdaf6d34f6a29215823b5a4f61366f2245))
* **ui:** show the direction in the editor and tidy small layout issues ([58fa5eb](https://github.com/slotmirror/slotmirror/commit/58fa5ebf9b7bb87bf68520b9fa7d64f429e63b79))
* **ui:** warn when an account has no loaded calendars ([#66](https://github.com/slotmirror/slotmirror/issues/66)) ([cbec307](https://github.com/slotmirror/slotmirror/commit/cbec3074a3af177b3e4fe430c0987e570e5f9f22))
* **ui:** widen the header with the editor and use short labels in the overview ([0241432](https://github.com/slotmirror/slotmirror/commit/02414329ab8101bc566d2a5c7d88a11e3d894f02))
* **website:** add robots.txt, structured data and preview tags for search engines ([#72](https://github.com/slotmirror/slotmirror/issues/72)) ([8faba37](https://github.com/slotmirror/slotmirror/commit/8faba373a8c5144afa0e8433b75c7236cb9900bc))
* **website:** align the link preview and page texts with the hero headline ([#50](https://github.com/slotmirror/slotmirror/issues/50)) ([b24bfa0](https://github.com/slotmirror/slotmirror/commit/b24bfa06c6bd44ad8c10ece6080be8f2dc12da79))
* **website:** drop the license from the hero and the footer ([#58](https://github.com/slotmirror/slotmirror/issues/58)) ([f431bb5](https://github.com/slotmirror/slotmirror/commit/f431bb503be9ecceaa654ffd8884e5d2cbed5799))


### Performance

* import signing and encryption keys once per isolate ([e733cac](https://github.com/slotmirror/slotmirror/commit/e733cacbc9f14915898d0024d5f19a2de01e4aae))
* **sync:** cut cpu per sync run ([#22](https://github.com/slotmirror/slotmirror/issues/22)) ([3c39336](https://github.com/slotmirror/slotmirror/commit/3c39336a4ab44aae07234b998171b731130a1e5f))


### Documentation

* add a logo lockup with the wordmark, for light and dark backgrounds ([c5f2a43](https://github.com/slotmirror/slotmirror/commit/c5f2a430faa670f2b36b9f15ffd2b04621761ad8))
* add a marketing demo gif with cursor and zoom to the readme ([aa9e528](https://github.com/slotmirror/slotmirror/commit/aa9e52877919239a8058c93194d4c095c51a0a13))
* add contributing guide, security policy, code of conduct and agent guide ([765e075](https://github.com/slotmirror/slotmirror/commit/765e07546fb8533bc4f13d661b9097d078e771f5))
* **agents:** name mcp-oauth.ts as a query module for the mcp endpoint ([#168](https://github.com/slotmirror/slotmirror/issues/168)) ([b77be65](https://github.com/slotmirror/slotmirror/commit/b77be6548548010062068c77eea898328f50fb99))
* **alerts:** show how one healthchecks.io check takes both secrets ([#70](https://github.com/slotmirror/slotmirror/issues/70)) ([d1fcb75](https://github.com/slotmirror/slotmirror/commit/d1fcb75ac995b915d944b67ad6088b39d0b80c88))
* describe provider rate limits and the call queue ([61564a2](https://github.com/slotmirror/slotmirror/commit/61564a2257a4b37008725f01254230b3361ef040))
* describe the hourly full sync and the self-service data deletion ([83a5389](https://github.com/slotmirror/slotmirror/commit/83a5389d2998afe0c65254d06377a0bca30f01b7))
* **design:** add the github social preview image ([1752a7f](https://github.com/slotmirror/slotmirror/commit/1752a7f8011f4cfed2caa4a1d26c9becb4f215bf))
* **design:** point the social preview source at repo paths ([5482d06](https://github.com/slotmirror/slotmirror/commit/5482d0637913470bafe206e427c5753fe27113f5))
* **license:** drop license-mit and link the mit text at its last commit ([#98](https://github.com/slotmirror/slotmirror/issues/98)) ([994401c](https://github.com/slotmirror/slotmirror/commit/994401c55e68fd66f8df2a3cbc708547d363add5))
* **license:** relicense to agpl-3.0 and add a contributor license agreement ([#36](https://github.com/slotmirror/slotmirror/issues/36)) ([3ead4bf](https://github.com/slotmirror/slotmirror/commit/3ead4bf2d540ac7d97fcd4b204b2476c11dcc4bf))
* note the asset folder for deployments with their own config ([#121](https://github.com/slotmirror/slotmirror/issues/121)) ([0ea7471](https://github.com/slotmirror/slotmirror/commit/0ea74719cae173b6c48ba38ea7a9d82debd3cb01))
* point repo links to the slotmirror organization ([#85](https://github.com/slotmirror/slotmirror/issues/85)) ([10e63ea](https://github.com/slotmirror/slotmirror/commit/10e63ea56ed56bfd7064e376f9fe04a760c9ca99))
* **quickstart:** deploy first, then OAuth app, then secrets ([#44](https://github.com/slotmirror/slotmirror/issues/44)) ([b63e4c5](https://github.com/slotmirror/slotmirror/commit/b63e4c5c17559b042cb5f4f5857248136e33f17f))
* **readme:** add coffee link, ci badges and support footer ([b7387fd](https://github.com/slotmirror/slotmirror/commit/b7387fdc062a22b0df755a297712b9da70b56e48))
* **readme:** point to the provider guides and list what setup needs ([#48](https://github.com/slotmirror/slotmirror/issues/48)) ([18a4026](https://github.com/slotmirror/slotmirror/commit/18a40267ab1cea9966a3cf8f099c57536f6a0a90))
* rewrite the readme for the launch ([710b5ad](https://github.com/slotmirror/slotmirror/commit/710b5adf32524e6f35e9a16c885da45313de1ef0))
* show the new interface in the screenshots and the demo ([#119](https://github.com/slotmirror/slotmirror/issues/119)) ([8d99507](https://github.com/slotmirror/slotmirror/commit/8d9950774857b7096cbeade79a2879c665c08a51))
* **sync:** warn that short graph field lists drop the marker ([85834a1](https://github.com/slotmirror/slotmirror/commit/85834a1cfe9b161ed975923a4791dad9777e9a56))
* **upgrade:** add a guide to update a deployment and go back ([#45](https://github.com/slotmirror/slotmirror/issues/45)) ([7a13a47](https://github.com/slotmirror/slotmirror/commit/7a13a47ed3114720cf09c3dbe70fe4978d009caa))
* **website:** add a guide on self-hosted calendar sync ([#73](https://github.com/slotmirror/slotmirror/issues/73)) ([cdb51ff](https://github.com/slotmirror/slotmirror/commit/cdb51ffd009dcd63676004dd849b1a2b00e86f6e))
* **website:** explain in each guide why the built-in calendar options fall short ([#74](https://github.com/slotmirror/slotmirror/issues/74)) ([b59da15](https://github.com/slotmirror/slotmirror/commit/b59da15612fa01f91fcbbdda77f886eb4199a1ad))
* **website:** give pages titles and descriptions that match what people search for ([#75](https://github.com/slotmirror/slotmirror/issues/75)) ([f9c05b9](https://github.com/slotmirror/slotmirror/commit/f9c05b97c2d9023aa3c3127cec1542d5c55c9d49))

## [0.6.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.5.1...slotmirror-v0.6.0) (2026-12-03)


### Features

* **permissions:** stage 0 core with an operation catalog and permitkit ([#147](https://github.com/slotmirror/slotmirror/issues/147)) ([43e462e](https://github.com/slotmirror/slotmirror/commit/43e462e4e7b28d2054eb92a12c554a318bd55f28))
* **rules:** copy titles of private events when a rule allows it ([#164](https://github.com/slotmirror/slotmirror/issues/164)) ([62b170b](https://github.com/slotmirror/slotmirror/commit/62b170bac6008f7d67d05952e15ada71a76ccba4))
* **website:** add the visitor country to analytics ([#148](https://github.com/slotmirror/slotmirror/issues/148)) ([083a4c4](https://github.com/slotmirror/slotmirror/commit/083a4c4f224c58ab65c402ad4be001d4efd42f9e))


### Bug fixes

* **session:** accept only the spelling of a signature that signPayload writes ([#157](https://github.com/slotmirror/slotmirror/issues/157)) ([634f707](https://github.com/slotmirror/slotmirror/commit/634f707f0200be31e5657096d2db2631c48c5428))


### Documentation

* **agents:** name mcp-oauth.ts as a query module for the mcp endpoint ([#168](https://github.com/slotmirror/slotmirror/issues/168)) ([9d87168](https://github.com/slotmirror/slotmirror/commit/9d87168e4152ab3e767c74ca6af52971fa469a37))

## [0.5.1](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.5.0...slotmirror-v0.5.1) (2026-11-26)


### Bug fixes

* **mirroring:** name the all-events row of a calendar that is no longer a source ([#139](https://github.com/slotmirror/slotmirror/issues/139)) ([11433a3](https://github.com/slotmirror/slotmirror/commit/11433a3be1a220dcf35c8378c9ca9161f8727e40))

## [0.5.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.4.0...slotmirror-v0.5.0) (2026-11-25)


### Features

* **rules:** carry a category and tentative for all events of a source calendar ([#137](https://github.com/slotmirror/slotmirror/issues/137)) ([9bc2ca4](https://github.com/slotmirror/slotmirror/commit/9bc2ca47c5f5eff807c88b96515f6a5abb8f2a81))

## [0.4.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.3.0...slotmirror-v0.4.0) (2026-11-24)


### Features

* **rules:** carry chosen source categories onto mirrored blocks ([#120](https://github.com/slotmirror/slotmirror/issues/120)) ([57f8d96](https://github.com/slotmirror/slotmirror/commit/57f8d96277477e66f891af2d2b03aed02560eeef))
* **rules:** show carried copies from google as tentative in outlook ([#123](https://github.com/slotmirror/slotmirror/issues/123)) ([c5d5d2e](https://github.com/slotmirror/slotmirror/commit/c5d5d2ead2cba0ba8c2435264c0c54f774fed803))


### Bug fixes

* **ui:** let the frame fill the window and dock the panel at its edge ([#122](https://github.com/slotmirror/slotmirror/issues/122)) ([c4c2e6b](https://github.com/slotmirror/slotmirror/commit/c4c2e6b4de10a157e6142f7a70b22cbd8c77d75d))


### Documentation

* note the asset folder for deployments with their own config ([#121](https://github.com/slotmirror/slotmirror/issues/121)) ([60316f0](https://github.com/slotmirror/slotmirror/commit/60316f0218bd1603f5696cf8612f663dc242eae1))
* show the new interface in the screenshots and the demo ([#119](https://github.com/slotmirror/slotmirror/issues/119)) ([b16d8ca](https://github.com/slotmirror/slotmirror/commit/b16d8ca08f15145e092110e10218043f862b1758))

## [0.3.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.2.0...slotmirror-v0.3.0) (2026-11-23)


### Features

* **ui:** redesign the app pages and serve them at the root ([#112](https://github.com/slotmirror/slotmirror/issues/112)) ([06332e6](https://github.com/slotmirror/slotmirror/commit/06332e614437e2b255bb28dc1039a1832554fb54))

## [0.2.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.1.0...slotmirror-v0.2.0) (2026-11-22)


### Features

* **consent:** frame the app consent as a step outside the app ([#100](https://github.com/slotmirror/slotmirror/issues/100)) ([4c0a509](https://github.com/slotmirror/slotmirror/commit/4c0a5096f1eac9d07ad3753f076e91abdc8b81fa))
* **mcp:** add list_events for events across all source calendars ([#114](https://github.com/slotmirror/slotmirror/issues/114)) ([61b204e](https://github.com/slotmirror/slotmirror/commit/61b204e407ca37fb17899ad9d4752f97cd106f4e))
* **node:** add the SQLite registry database ([#91](https://github.com/slotmirror/slotmirror/issues/91)) ([90bb298](https://github.com/slotmirror/slotmirror/commit/90bb298f28b311c6c76dde9b0f0ed67998e03c31))
* **telemetry:** log structured events with a request id through a runtime port ([#102](https://github.com/slotmirror/slotmirror/issues/102)) ([38d0201](https://github.com/slotmirror/slotmirror/commit/38d020112209deb047912971fb5005e7cd7e12a6))
* **website:** add an imprint and a privacy notice for slotmirror.com ([#93](https://github.com/slotmirror/slotmirror/issues/93)) ([662c533](https://github.com/slotmirror/slotmirror/commit/662c533fa91c9f856f564ae24d4846e94fab0310))
* **website:** rebuild the home page around trust, setup effort and the waitlist ([#101](https://github.com/slotmirror/slotmirror/issues/101)) ([04679ea](https://github.com/slotmirror/slotmirror/commit/04679eadbb4568eb71453d248d8e342b77017ddd))
* **website:** redesign the home page around a live demo and showcase cards ([#92](https://github.com/slotmirror/slotmirror/issues/92)) ([f9b5685](https://github.com/slotmirror/slotmirror/commit/f9b5685e8a4d0f554f76882cb1453c3751f8a791))


### Bug fixes

* **auth:** redirect after sign-out when the body cannot be read ([#116](https://github.com/slotmirror/slotmirror/issues/116)) ([91bd53b](https://github.com/slotmirror/slotmirror/commit/91bd53bef143ff7359348d2f119802a5e1fcf92b))
* **calendars:** skip a calendar that does not fit the schema and read every page ([#99](https://github.com/slotmirror/slotmirror/issues/99)) ([8fe34c3](https://github.com/slotmirror/slotmirror/commit/8fe34c35bde536e41f71fd7016c4b3863d56abc5))
* **consent:** add the language switch to the consent page ([#117](https://github.com/slotmirror/slotmirror/issues/117)) ([9ca8c2e](https://github.com/slotmirror/slotmirror/commit/9ca8c2e7053664158a12e55468169cad08fa5765))
* **graph:** accept a calendar whose owner is null ([#97](https://github.com/slotmirror/slotmirror/issues/97)) ([0bb5f09](https://github.com/slotmirror/slotmirror/commit/0bb5f0978b6e7b1e07e55ab35a6235bfb37aef20))
* **log:** log why listing calendars failed inside the account instance ([#96](https://github.com/slotmirror/slotmirror/issues/96)) ([81cb350](https://github.com/slotmirror/slotmirror/commit/81cb350d58f4d8d2fee8f5c1cef38e1f13e602b1))
* **log:** name the code and path of a schema error in error logs ([#95](https://github.com/slotmirror/slotmirror/issues/95)) ([f5bef68](https://github.com/slotmirror/slotmirror/commit/f5bef685bc3f69ef4e59d83e1426be25e0d3ac30))
* **release:** ignore release-please files in oxfmt and read the version in tests ([#86](https://github.com/slotmirror/slotmirror/issues/86)) ([3889106](https://github.com/slotmirror/slotmirror/commit/3889106dabf6b0cb84c969ab10e7ec43a93b8d20))
* **settings:** keep each rule's private mark when the switch is off ([#113](https://github.com/slotmirror/slotmirror/issues/113)) ([43e187b](https://github.com/slotmirror/slotmirror/commit/43e187bc61641c3ffda8087307fb07c315540036))


### Documentation

* **license:** drop license-mit and link the mit text at its last commit ([#98](https://github.com/slotmirror/slotmirror/issues/98)) ([8fe8430](https://github.com/slotmirror/slotmirror/commit/8fe8430987ab86451ae4431c0c5f6ae773aa6ddf))

## 0.1.0 (2026-11-06)


### Features

* **access:** check each route against an action catalog and let admins limit mcp to admins ([#84](https://github.com/slotmirror/slotmirror/issues/84)) ([fde4b24](https://github.com/slotmirror/slotmirror/commit/fde4b24b2ee3cf4e9c57d8c7fd308f54c29a634a))
* add operator alerts, comparison runs and a scenario suite ([#51](https://github.com/slotmirror/slotmirror/issues/51)) ([7d8a92e](https://github.com/slotmirror/slotmirror/commit/7d8a92e8b15b38c5b6bca3523e9330f485d5e22a))
* add public privacy page for each deployment ([4288122](https://github.com/slotmirror/slotmirror/commit/42881220d25639d3571a2f19b8befc08d76bea66))
* add sign-in provider limit, data jurisdiction and detail caps ([70dcfcf](https://github.com/slotmirror/slotmirror/commit/70dcfcff0760b93930f5898eec503982e236346a))
* add worker with microsoft sign-in, accounts and admin pages ([57310a5](https://github.com/slotmirror/slotmirror/commit/57310a57367157cc9fff7657aa497ee7b0ebc519))
* **alerts:** call an outside monitor from the hourly cron ([#69](https://github.com/slotmirror/slotmirror/issues/69)) ([7012beb](https://github.com/slotmirror/slotmirror/commit/7012beb03e3da1b49aeebc4c9533f825ae84244d))
* ask to reconnect broken accounts, set the block title, filter by category ([c316fb0](https://github.com/slotmirror/slotmirror/commit/c316fb095e36755b33fd41233bf945e9ab4a18ec))
* **audit:** add activity page and real sync status ([877f306](https://github.com/slotmirror/slotmirror/commit/877f306e8316e1974de2d75162587780604cff55))
* **audit:** add audit event table and 90-day retention ([9717aab](https://github.com/slotmirror/slotmirror/commit/9717aab273d4a299ff7d9b765f25c82e776e800e))
* **audit:** record auth, account and rule events ([0f2ce87](https://github.com/slotmirror/slotmirror/commit/0f2ce87a740af7ed486cdb2b2dd8e0f2d39560cb))
* **audit:** record sync runs and failures ([152b6f1](https://github.com/slotmirror/slotmirror/commit/152b6f1a2601e9bed6d625425500f48ac88c3394))
* **editor:** rebuild the rules editor with account working hours and a buffer per source ([#31](https://github.com/slotmirror/slotmirror/issues/31)) ([33fc76c](https://github.com/slotmirror/slotmirror/commit/33fc76c5675ec5bb04222f5f0f4dd385d2002dcf))
* **feeds:** add a private free/busy ics feed per user ([#18](https://github.com/slotmirror/slotmirror/issues/18)) ([24d7949](https://github.com/slotmirror/slotmirror/commit/24d7949d9b4e0414dd1911e1bf356bf9c491ffce))
* **google:** add google calendar through provider adapters ([2504341](https://github.com/slotmirror/slotmirror/commit/2504341ca6a4e00e61a8b9c7f754bd0ce7726985))
* load tests with simulated calendars, a source cache, and a view for many accounts ([957bf96](https://github.com/slotmirror/slotmirror/commit/957bf96480f069e204afd0be38a83ab0f3226b31))
* **mcp:** add a read-only MCP endpoint with personal API tokens ([#71](https://github.com/slotmirror/slotmirror/issues/71)) ([aff253a](https://github.com/slotmirror/slotmirror/commit/aff253a390153259bef9834d1cb000e1930949bc))
* **mcp:** connect MCP clients with the user's sign-in over OAuth ([#76](https://github.com/slotmirror/slotmirror/issues/76)) ([de3b6cd](https://github.com/slotmirror/slotmirror/commit/de3b6cdf63ba2f949746a0f0db1861adcbbe3050))
* offboarding with SCIM, account deletion and shorter sessions ([5f2ba85](https://github.com/slotmirror/slotmirror/commit/5f2ba85f823737f2e41068c28265ccd3e3ecd0df))
* **offboarding:** keep each removal as a tombstone and show what is left ([#59](https://github.com/slotmirror/slotmirror/issues/59)) ([85f0c89](https://github.com/slotmirror/slotmirror/commit/85f0c89eebbad3e1b758277e0cbe3d8d9ec9541a))
* **rules:** add rule page with preview and manual run ([eb26842](https://github.com/slotmirror/slotmirror/commit/eb2684208e9ba13899af59b279065528cfbc82b3))
* **rules:** start new rules paused and add pause and turn-on ([751aa05](https://github.com/slotmirror/slotmirror/commit/751aa052533877abe6f47deb3efd18c0b07b45e9))
* **scripts:** add a capacity probe for staged load runs ([#47](https://github.com/slotmirror/slotmirror/issues/47)) ([984cfbf](https://github.com/slotmirror/slotmirror/commit/984cfbfc02f110249d6c3519278e264d3f1ef146))
* **sync:** add an opt-in category list per direction ([#64](https://github.com/slotmirror/slotmirror/issues/64)) ([7265008](https://github.com/slotmirror/slotmirror/commit/726500867081a5478237b41e74ba100e920ea92a))
* **sync:** add an optional origin note to mirrored blocks ([#32](https://github.com/slotmirror/slotmirror/issues/32)) ([31981a1](https://github.com/slotmirror/slotmirror/commit/31981a11ef7620a02cb85e5caeee8856d72c0dcf))
* **sync:** add sync planner with recurring-event test matrix ([869ae26](https://github.com/slotmirror/slotmirror/commit/869ae266767ee8f420dcda17aeaaae1ed7ffcda4))
* **sync:** pause accounts that need reconnecting and show them on every page ([#16](https://github.com/slotmirror/slotmirror/issues/16)) ([185ef74](https://github.com/slotmirror/slotmirror/commit/185ef74eebfec729b3b9d100a4dc5370ae500326))
* **sync:** poll only calendars without push, and skip echoes of own writes ([32dea4b](https://github.com/slotmirror/slotmirror/commit/32dea4b37bfe2c7be67b3ac4f65fe43bdbbace81))
* **sync:** push notifications from Microsoft and Google ([95ca441](https://github.com/slotmirror/slotmirror/commit/95ca441e59f1b34210db854e6c22ad68a282b5ab))
* **sync:** remove blocks when a rule is deleted or an account is disconnected ([7de2830](https://github.com/slotmirror/slotmirror/commit/7de2830b2beca94c56a449b493946aed4d7b49db))
* **sync:** run rules in the target account's durable object ([3093887](https://github.com/slotmirror/slotmirror/commit/30938875dc1ed3fddc45df1923b138c04c959112))
* **ui:** add account colours and a configurable block colour per direction ([7a3ce11](https://github.com/slotmirror/slotmirror/commit/7a3ce11407fbed8585a7b67fb9a3b3b52a54bc65))
* **ui:** choose several source calendars per account ([b8b6cbb](https://github.com/slotmirror/slotmirror/commit/b8b6cbb4401130d26fd699ba05f145706a7f341f))
* **ui:** edit a source card without page reloads ([202641d](https://github.com/slotmirror/slotmirror/commit/202641df18694a77d6d9ea163fcce7395dd85a18))
* **ui:** first steps and a quick start for new users ([edbd1d2](https://github.com/slotmirror/slotmirror/commit/edbd1d2c7730f4036060a581c41c40c98ffb813a))
* **ui:** keep the overview next to the editor and remove blocks in the background ([c18346f](https://github.com/slotmirror/slotmirror/commit/c18346fca3e7122873fe57dd9a5c3814c72e20e3))
* **ui:** let users rename accounts ([d05519d](https://github.com/slotmirror/slotmirror/commit/d05519d906120fe296826ea2b22ea25cf7f488e2))
* **ui:** local times, quieter disconnect with confirmation, rules on the home page ([75caefb](https://github.com/slotmirror/slotmirror/commit/75caefbb24253def6fceace4a9e96ee90b676ced))
* **ui:** move the navigation into a sidebar and fix the setup traps ([#52](https://github.com/slotmirror/slotmirror/issues/52)) ([3799018](https://github.com/slotmirror/slotmirror/commit/3799018f57b2d2d2eac42c7135b56a77c66bafa6))
* **ui:** open the account settings inline instead of as a popup ([#68](https://github.com/slotmirror/slotmirror/issues/68)) ([887e802](https://github.com/slotmirror/slotmirror/commit/887e8023da1ad67f9881b5c091d30f6f496f6fa9))
* **ui:** replace the rule list with a calendar editor ([d2c8844](https://github.com/slotmirror/slotmirror/commit/d2c88441e80bac82a0a693c35f6a20e2acee6691))
* **ui:** save all editor changes with one button for the page ([37f8ca9](https://github.com/slotmirror/slotmirror/commit/37f8ca9853c6576d2cd4d4b2b68254ed7afedd61))
* **ui:** settings for all calendars, phone layout, one page width ([7f6f7d1](https://github.com/slotmirror/slotmirror/commit/7f6f7d1c7a920a7c1c6baaa6063b42bfcb7bc1fd))
* **ui:** show the build version in the footer ([#39](https://github.com/slotmirror/slotmirror/issues/39)) ([be3abef](https://github.com/slotmirror/slotmirror/commit/be3abefdc0bfc241d4e535fdaee416cce20c223e))
* **waitlist:** add a waitlist worker and a website form with double opt-in ([#38](https://github.com/slotmirror/slotmirror/issues/38)) ([e6ceeef](https://github.com/slotmirror/slotmirror/commit/e6ceeefb48406d11171661f93f8666862ccccfe8))
* **website:** add an Astro and Starlight site with docs, guides and changelog ([ea77143](https://github.com/slotmirror/slotmirror/commit/ea77143f6e9220d3fa51112c7a1a3601b6339d4d))
* **website:** add german versions of the guides ([#77](https://github.com/slotmirror/slotmirror/issues/77)) ([7e223de](https://github.com/slotmirror/slotmirror/commit/7e223de6abe96510634c8df0d78d9b7aa540d00b))
* **website:** build the home page from the c2 design ([91804c6](https://github.com/slotmirror/slotmirror/commit/91804c6f8e966622eb46f2a05f3ae1a0cd42ea59))
* **website:** let the demo move the meeting in every calendar ([afa6543](https://github.com/slotmirror/slotmirror/commit/afa6543232bf8ce3f9139f940e2fd43a5e6f65b5))
* **website:** rank the home page call to action and drop the unmeasured speed claim ([#46](https://github.com/slotmirror/slotmirror/issues/46)) ([b98cfb4](https://github.com/slotmirror/slotmirror/commit/b98cfb49f33178c989d39eda1d154a709f9a48de))
* **website:** serve the website from Cloudflare and measure it with cookieless PostHog ([#37](https://github.com/slotmirror/slotmirror/issues/37)) ([c37c59b](https://github.com/slotmirror/slotmirror/commit/c37c59b167627d09e1fecf3d1aa09a26c3430173))
* **website:** show the colours in the editor screenshot and the docs link on phones ([d251845](https://github.com/slotmirror/slotmirror/commit/d2518459e88252af8318779eb664dd12e2f6cc05))


### Bug fixes

* **audit:** record failed manual runs, not only alarm runs ([2e32c54](https://github.com/slotmirror/slotmirror/commit/2e32c54a74f6d9422d327aa97bf4019c31270a05))
* **compare:** stop a comparison when its owner no longer has access ([#63](https://github.com/slotmirror/slotmirror/issues/63)) ([5786958](https://github.com/slotmirror/slotmirror/commit/5786958a78d777603f608f2807bbad4593170161))
* **config:** keep dashboard settings across deploys ([#40](https://github.com/slotmirror/slotmirror/issues/40)) ([9839278](https://github.com/slotmirror/slotmirror/commit/98392782a232b875edff67e711e9c5ecc8287215))
* **editor:** let users turn a direction off when the target is read-only ([#24](https://github.com/slotmirror/slotmirror/issues/24)) ([b6d0f91](https://github.com/slotmirror/slotmirror/commit/b6d0f91f66baf0957a80170426b9a890b9905a40))
* **editor:** re-create lost group rules and survive concurrent saves ([#27](https://github.com/slotmirror/slotmirror/issues/27)) ([d36d699](https://github.com/slotmirror/slotmirror/commit/d36d6999bcec27361c651c5bc9187ae4186291df))
* **editor:** save all changes or none, and fix stale status, names and copy ([#28](https://github.com/slotmirror/slotmirror/issues/28)) ([c0fe631](https://github.com/slotmirror/slotmirror/commit/c0fe631314b07e68ef5b8e960a67e40578c9bfdd))
* **editor:** save settings in one batch and queue trims once per account ([#30](https://github.com/slotmirror/slotmirror/issues/30)) ([7e90bcd](https://github.com/slotmirror/slotmirror/commit/7e90bcdaeddf4eabf700ea5a6fe327b62bcdabc1))
* **logs:** keep provider error descriptions out of logs ([#29](https://github.com/slotmirror/slotmirror/issues/29)) ([3ebe81e](https://github.com/slotmirror/slotmirror/commit/3ebe81e8d35ffeec0f9ee13db0a725704837cf82))
* **rules:** offer only own calendars as targets and allow a 365-day window ([8e5db29](https://github.com/slotmirror/slotmirror/commit/8e5db29d4ff2b9b22ebd44035b1f63cd965bb6e5))
* **sync:** back off failed removals and respect retry-after ([#20](https://github.com/slotmirror/slotmirror/issues/20)) ([dc2fd13](https://github.com/slotmirror/slotmirror/commit/dc2fd13baa400ce0cafde98bd839fddefd7058fa))
* **sync:** check graph notifications in an alarm, after the write that caused them ([#10](https://github.com/slotmirror/slotmirror/issues/10)) ([8da32d7](https://github.com/slotmirror/slotmirror/commit/8da32d7086a4a85c168bb45b1fb10d7758615829))
* **sync:** keep queued removals and rules when the queue changes during a run ([#5](https://github.com/slotmirror/slotmirror/issues/5)) ([f424ff4](https://github.com/slotmirror/slotmirror/commit/f424ff4a5dfbd6f23f359818b38e7e075e290f27))
* **sync:** keep retrying removals of a retiring account ([#26](https://github.com/slotmirror/slotmirror/issues/26)) ([3bf4677](https://github.com/slotmirror/slotmirror/commit/3bf46774097822e42cf49a6d84259928b452025e))
* **sync:** keep the cron loop, google all-day changes and follower rules working ([#21](https://github.com/slotmirror/slotmirror/issues/21)) ([ce42520](https://github.com/slotmirror/slotmirror/commit/ce42520d59aa728a19c40dda4a6b14dc20a716a6))
* **sync:** let each rule manage only its own blocks ([a2ef78d](https://github.com/slotmirror/slotmirror/commit/a2ef78d6f0d5818d55c6c6f67fc6b52069a59923))
* **sync:** remove blocks beyond a lowered days-ahead window ([#25](https://github.com/slotmirror/slotmirror/issues/25)) ([1529d2c](https://github.com/slotmirror/slotmirror/commit/1529d2c052d7740b360dacccbdaa0d9ea0a4352e))
* **sync:** retry failed sync requests and compare google echoes with the notification time ([#15](https://github.com/slotmirror/slotmirror/issues/15)) ([2f03a57](https://github.com/slotmirror/slotmirror/commit/2f03a577cbc4af6ffe2f472c7b2cde36f416f0b6))
* **sync:** run a full cycle again for changes that arrive during a cycle ([#19](https://github.com/slotmirror/slotmirror/issues/19)) ([e28204a](https://github.com/slotmirror/slotmirror/commit/e28204ad0768e5efea4f467e3bde75e80ac485dd))
* **sync:** run one provider call per mailbox at a time ([d22522c](https://github.com/slotmirror/slotmirror/commit/d22522c9f549151a192cd298b4dbd40032ab342d))
* **sync:** run one rule per alarm ([9e58cab](https://github.com/slotmirror/slotmirror/commit/9e58cabd42829bc52a1a54eea66d64fe9c884716))
* **sync:** skip google notifications about blocks this deployment wrote ([#8](https://github.com/slotmirror/slotmirror/issues/8)) ([d4b402c](https://github.com/slotmirror/slotmirror/commit/d4b402cc39241e72ee0025ee7c37090aeeb49f83)), closes [#7](https://github.com/slotmirror/slotmirror/issues/7)
* **sync:** stop re-creating all-day blocks at the window edges ([#23](https://github.com/slotmirror/slotmirror/issues/23)) ([cc319df](https://github.com/slotmirror/slotmirror/commit/cc319df15a003845c1db788906de31c412364c90))
* **sync:** wait for retry-after when a provider throttles ([fde7c67](https://github.com/slotmirror/slotmirror/commit/fde7c6712d7e4158040254c935cab320e9694d40))
* **sync:** write one block where several rules would write equal ones ([#4](https://github.com/slotmirror/slotmirror/issues/4)) ([34c4235](https://github.com/slotmirror/slotmirror/commit/34c4235eb76a7e6b0de3d7f9bbb2bf18e94c43d9))
* **ui:** align the account menu with the avatar at every width ([#13](https://github.com/slotmirror/slotmirror/issues/13)) ([ef00b93](https://github.com/slotmirror/slotmirror/commit/ef00b931109d3d2b329d65764a009fcc71c88ca3))
* **ui:** check every source calendar of a direction with real events ([7956239](https://github.com/slotmirror/slotmirror/commit/7956239bb8ec0ade35ac83d345733758e7b5e2de))
* **ui:** clear the block colour on reset and show the google colour in the example ([cd11cd1](https://github.com/slotmirror/slotmirror/commit/cd11cd17ede63396799277e34c1b5345587cfd08))
* **ui:** explain the sync settings and show them as switches ([86bc7cf](https://github.com/slotmirror/slotmirror/commit/86bc7cf051e17aa01f53ab8581c98a7504385e32))
* **ui:** keep account names whole in the rules overview ([#67](https://github.com/slotmirror/slotmirror/issues/67)) ([2cac23e](https://github.com/slotmirror/slotmirror/commit/2cac23ebee473e46b8cc832dc15990deffd1e384))
* **ui:** keep assigned account colours when another account gets a chosen colour ([8fcc17c](https://github.com/slotmirror/slotmirror/commit/8fcc17c328f7a3cb75b10d5395b403cc3c484069))
* **ui:** keep the sidebar on the privacy page for a signed-in user ([#65](https://github.com/slotmirror/slotmirror/issues/65)) ([ba8ae18](https://github.com/slotmirror/slotmirror/commit/ba8ae18d36f8ab75d1e845b1b5451cb772d1c583))
* **ui:** plain words for the inline check, and keep the chosen button readable on hover ([aac8f99](https://github.com/slotmirror/slotmirror/commit/aac8f99b6cfda0249bd6ccfe3835401035a8028e))
* **ui:** send a doctype so that browsers use standards mode ([e39bde0](https://github.com/slotmirror/slotmirror/commit/e39bde004ef2cc55af8260153631a99f3c67d8ed))
* **ui:** show the direction in the editor and tidy small layout issues ([9783a8a](https://github.com/slotmirror/slotmirror/commit/9783a8a67296828593b863fc40b3a547e7ccfd75))
* **ui:** warn when an account has no loaded calendars ([#66](https://github.com/slotmirror/slotmirror/issues/66)) ([8badca2](https://github.com/slotmirror/slotmirror/commit/8badca222a44116bf508d67661c68945fe9d26b5))
* **ui:** widen the header with the editor and use short labels in the overview ([e19aa42](https://github.com/slotmirror/slotmirror/commit/e19aa420a3298966f69ae87c059952a8bd813cf8))
* **website:** add robots.txt, structured data and preview tags for search engines ([#72](https://github.com/slotmirror/slotmirror/issues/72)) ([b5694f1](https://github.com/slotmirror/slotmirror/commit/b5694f1e05959644c278afd37a84410084505858))
* **website:** align the link preview and page texts with the hero headline ([#50](https://github.com/slotmirror/slotmirror/issues/50)) ([c004597](https://github.com/slotmirror/slotmirror/commit/c004597780e8b897a2d049362e0f9e25303f8463))
* **website:** drop the license from the hero and the footer ([#58](https://github.com/slotmirror/slotmirror/issues/58)) ([fb493c9](https://github.com/slotmirror/slotmirror/commit/fb493c914ce4b1a12c19bd7232b7d92e7c61dde5))


### Performance

* import signing and encryption keys once per isolate ([3affbf9](https://github.com/slotmirror/slotmirror/commit/3affbf984b9d75ae54c2757a3f06a40ff1aa2eb8))
* **sync:** cut cpu per sync run ([#22](https://github.com/slotmirror/slotmirror/issues/22)) ([45d7b2f](https://github.com/slotmirror/slotmirror/commit/45d7b2feb73f7e45ff8ecd0696d00e2f64a29c05))


### Documentation

* add a logo lockup with the wordmark, for light and dark backgrounds ([9d9fb46](https://github.com/slotmirror/slotmirror/commit/9d9fb46d3353e83ca20ebb9786cf7cfe22cf0b76))
* add a marketing demo gif with cursor and zoom to the readme ([c692e3e](https://github.com/slotmirror/slotmirror/commit/c692e3ef6193b7ed58ae3ce7b225590e21e7350a))
* add contributing guide, security policy, code of conduct and agent guide ([a04424d](https://github.com/slotmirror/slotmirror/commit/a04424d2ffd5bcdcb5809acfdca334cc98d8324d))
* **alerts:** show how one healthchecks.io check takes both secrets ([#70](https://github.com/slotmirror/slotmirror/issues/70)) ([0aa9f66](https://github.com/slotmirror/slotmirror/commit/0aa9f662906f6cb49b887dae479ae71271018809))
* describe provider rate limits and the call queue ([2710c92](https://github.com/slotmirror/slotmirror/commit/2710c9293e1a5fddeeca76ed119afaa215a4a484))
* describe the hourly full sync and the self-service data deletion ([64ac5bf](https://github.com/slotmirror/slotmirror/commit/64ac5bfb7fd79f0163935baeecacc6377b5f63eb))
* **design:** add the github social preview image ([34eef3d](https://github.com/slotmirror/slotmirror/commit/34eef3da7e8ba23277e5dfe7096e1bffd68ab80a))
* **design:** point the social preview source at repo paths ([84a4d2d](https://github.com/slotmirror/slotmirror/commit/84a4d2dc0a46663642e40bcbaab3cc80b35fb2ce))
* **license:** relicense to agpl-3.0 and add a contributor license agreement ([#36](https://github.com/slotmirror/slotmirror/issues/36)) ([989d81c](https://github.com/slotmirror/slotmirror/commit/989d81c808c0867e1090d1926deae730370752ca))
* point repo links to the slotmirror organization ([#85](https://github.com/slotmirror/slotmirror/issues/85)) ([1385438](https://github.com/slotmirror/slotmirror/commit/1385438cb0d359672a1b83c0905ea88d36a370d7))
* **quickstart:** deploy first, then OAuth app, then secrets ([#44](https://github.com/slotmirror/slotmirror/issues/44)) ([cc95c1e](https://github.com/slotmirror/slotmirror/commit/cc95c1ef2512b500f9fb91f16ee6ad0bdefcd998))
* **readme:** add coffee link, ci badges and support footer ([93ce752](https://github.com/slotmirror/slotmirror/commit/93ce7520f31641634397cc3f6aede046fab22987))
* **readme:** point to the provider guides and list what setup needs ([#48](https://github.com/slotmirror/slotmirror/issues/48)) ([405b128](https://github.com/slotmirror/slotmirror/commit/405b128f3b728525107272f4c3744b9605708cb0))
* rewrite the readme for the launch ([e67c4db](https://github.com/slotmirror/slotmirror/commit/e67c4db0c5022405f61e51d2f2bd31189a32d5c7))
* **sync:** warn that short graph field lists drop the marker ([d8d9020](https://github.com/slotmirror/slotmirror/commit/d8d90201d168eca19548123ce995f0a6a9534330))
* **upgrade:** add a guide to update a deployment and go back ([#45](https://github.com/slotmirror/slotmirror/issues/45)) ([f004296](https://github.com/slotmirror/slotmirror/commit/f00429641b8991388072609ec6e6355eaf93f4d6))
* **website:** add a guide on self-hosted calendar sync ([#73](https://github.com/slotmirror/slotmirror/issues/73)) ([ef4f8b0](https://github.com/slotmirror/slotmirror/commit/ef4f8b071b1760d7d97af402a6cd3b65d73cd6c8))
* **website:** explain in each guide why the built-in calendar options fall short ([#74](https://github.com/slotmirror/slotmirror/issues/74)) ([759235f](https://github.com/slotmirror/slotmirror/commit/759235f77057ac722ad90d2e98f1a1d8262c7883))
* **website:** give pages titles and descriptions that match what people search for ([#75](https://github.com/slotmirror/slotmirror/issues/75)) ([76db5c4](https://github.com/slotmirror/slotmirror/commit/76db5c4f03b6877e9c127f7e5bfa1aa72f1b99e2))
