# Changelog

## [0.8.1](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.8.0...slotmirror-v0.8.1) (2026-12-23)


### Performance

* **mcp:** cut the cpu time of the first request of an isolate ([#234](https://github.com/slotmirror/slotmirror/issues/234)) ([fe9d4d5](https://github.com/slotmirror/slotmirror/commit/fe9d4d54bdc9c48ac043ab13691666735327ee4c))

## [0.8.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.7.0...slotmirror-v0.8.0) (2026-12-21)


### Features

* **api:** add the read-only rest api v1 with an openapi document ([#187](https://github.com/slotmirror/slotmirror/issues/187)) ([7712f59](https://github.com/slotmirror/slotmirror/commit/7712f59fbd390a7e9bdc85193a3517e7cd057cb3))
* **api:** show eventsWrite per calendar in list_calendars ([#210](https://github.com/slotmirror/slotmirror/issues/210)) ([b0a22d4](https://github.com/slotmirror/slotmirror/commit/b0a22d4f9f8729271084a5829cc41aab1dbb6bb8))
* **api:** write events through rest and mcp behind MCP_EVENTS_WRITE_ENABLED ([#209](https://github.com/slotmirror/slotmirror/issues/209)) ([7204530](https://github.com/slotmirror/slotmirror/commit/7204530c1b589e6c7af52cf0165ff932eee4bc4e))
* **cli:** add login and logout with oauth and the system keychain ([#216](https://github.com/slotmirror/slotmirror/issues/216)) ([ac95d2c](https://github.com/slotmirror/slotmirror/commit/ac95d2c41e0eb7b38a499d6c0c38af420616c14b))
* **cli:** add the freebusy and free-time commands on the rest api v1 ([#208](https://github.com/slotmirror/slotmirror/issues/208)) ([a086d15](https://github.com/slotmirror/slotmirror/commit/a086d150f0da48706210b0552082d5e16305cd0e))
* **cli:** add the read-only slotmirror cli on the rest api v1 ([#189](https://github.com/slotmirror/slotmirror/issues/189)) ([fe5d648](https://github.com/slotmirror/slotmirror/commit/fe5d64888647c5252d9a6f0bd99986c97e0257be))
* **cli:** add the sync, rule and event write commands on the rest api v1 ([#215](https://github.com/slotmirror/slotmirror/issues/215)) ([50c32b2](https://github.com/slotmirror/slotmirror/commit/50c32b2b6fae9d7f81517c049142b663abfadb47))
* **cli:** store the sign-in in the Windows Credential Manager ([#220](https://github.com/slotmirror/slotmirror/issues/220)) ([7ff2d7a](https://github.com/slotmirror/slotmirror/commit/7ff2d7a1ffbb39b6a87a3dbf768d37d25047aefe))
* **mcp:** add free/busy and free-time tools behind MCP_FREEBUSY_ENABLED ([#200](https://github.com/slotmirror/slotmirror/issues/200)) ([a717c54](https://github.com/slotmirror/slotmirror/commit/a717c54858b46f2cd6607c6a642273bd76d85023))
* **mcp:** add sync control tools behind MCP_SYNC_WRITE_ENABLED ([#204](https://github.com/slotmirror/slotmirror/issues/204)) ([6be2951](https://github.com/slotmirror/slotmirror/commit/6be2951f28aadafa9bfa946343b28dc8d062b9ab))
* **mirroring:** list other rules and edit their skip list ([#188](https://github.com/slotmirror/slotmirror/issues/188)) ([d725574](https://github.com/slotmirror/slotmirror/commit/d725574bebc94086666bc7bbb7b9d9476ba79512))


### Bug fixes

* **cli:** compare enums and consts, sanitize the refresh warning, check logout --url ([#219](https://github.com/slotmirror/slotmirror/issues/219)) ([f7a9947](https://github.com/slotmirror/slotmirror/commit/f7a99471793d15747b99f542198f74581d71ddf1))
* **cli:** follow the measured secret-tool contract and prove it against gnome-keyring in ci ([#222](https://github.com/slotmirror/slotmirror/issues/222)) ([a82fcd2](https://github.com/slotmirror/slotmirror/commit/a82fcd2dd9f0f820e70b51707be69e604752463a))
* **cli:** harden login and logout after review ([#217](https://github.com/slotmirror/slotmirror/issues/217)) ([9152fb0](https://github.com/slotmirror/slotmirror/commit/9152fb080956a64d4bfff205a1d7324349762d93))
* **cli:** hold a pending request so that its timeout abort reaches it ([#202](https://github.com/slotmirror/slotmirror/issues/202)) ([f0c9658](https://github.com/slotmirror/slotmirror/commit/f0c96580d6ed06274c261a3b5a7430f509d553e8))
* **cli:** read every macos keychain write back and prove the store in ci ([#223](https://github.com/slotmirror/slotmirror/issues/223)) ([7a2891e](https://github.com/slotmirror/slotmirror/commit/7a2891e2f38fe73e45fd74490c1864d5da7a1161))
* **cli:** say when a blocked keychain may still hold a sign-in ([#221](https://github.com/slotmirror/slotmirror/issues/221)) ([ae15dcf](https://github.com/slotmirror/slotmirror/commit/ae15dcf99e6963c4274d748bab187eb699034530))
* close the low findings of the event-write and tokens reviews ([#214](https://github.com/slotmirror/slotmirror/issues/214)) ([79be9cf](https://github.com/slotmirror/slotmirror/commit/79be9cf6dcce7db66d0b27e4800bf870b348e354))
* **deps:** use css-what 8.1.0 to close three advisories ([#197](https://github.com/slotmirror/slotmirror/issues/197)) ([b9c8e60](https://github.com/slotmirror/slotmirror/commit/b9c8e60266145b1feacf284fe3f325e85c1934a9))
* **mcp:** make the consent and token pages truthful about sync control ([#207](https://github.com/slotmirror/slotmirror/issues/207)) ([36590c9](https://github.com/slotmirror/slotmirror/commit/36590c958b86af395f4826015624b86c028d1279))
* **tokens:** mark read scopes as off while their feature is off ([#212](https://github.com/slotmirror/slotmirror/issues/212)) ([7c57c07](https://github.com/slotmirror/slotmirror/commit/7c57c07f4f7629a932e3d0de399c10ae039c8dd4))

## [0.7.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.6.1...slotmirror-v0.7.0) (2026-12-10)


### Features

* **rules:** skip categories per rule ([#179](https://github.com/slotmirror/slotmirror/issues/179)) ([77d34d2](https://github.com/slotmirror/slotmirror/commit/77d34d2685459ad5f9408b3591895bfeccfadc64))

## [0.6.1](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.6.0...slotmirror-v0.6.1) (2026-12-04)


### Bug fixes

* **boundaries:** fail the cycle gate on an empty graph or a malformed baseline ([#173](https://github.com/slotmirror/slotmirror/issues/173)) ([a953214](https://github.com/slotmirror/slotmirror/commit/a953214754e484c9bf84373549728262e89f5ae1))


### Documentation

* point commit links at the rewritten history ([#172](https://github.com/slotmirror/slotmirror/issues/172)) ([4c57961](https://github.com/slotmirror/slotmirror/commit/4c57961ef082059b98ffaa6dc4b44866dc0ee24b))

## [0.6.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.5.1...slotmirror-v0.6.0) (2026-12-03)


### Features

* **permissions:** stage 0 core with an operation catalog and permitkit ([#147](https://github.com/slotmirror/slotmirror/issues/147)) ([aeade44](https://github.com/slotmirror/slotmirror/commit/aeade440b5a32656c543ba5a5f29a6e56c8945e2))
* **rules:** copy titles of private events when a rule allows it ([#164](https://github.com/slotmirror/slotmirror/issues/164)) ([0f22670](https://github.com/slotmirror/slotmirror/commit/0f2267041a3cd4f62d9a623df4126b6475508658))
* **website:** add the visitor country to analytics ([#148](https://github.com/slotmirror/slotmirror/issues/148)) ([4e2003e](https://github.com/slotmirror/slotmirror/commit/4e2003efd3fb3ef058f8297c0735d4037523cd16))


### Bug fixes

* **session:** accept only the spelling of a signature that signPayload writes ([#157](https://github.com/slotmirror/slotmirror/issues/157)) ([75702dd](https://github.com/slotmirror/slotmirror/commit/75702dd5150fa14b640712936b4c2695db894775))


### Documentation

* **agents:** name mcp-oauth.ts as a query module for the mcp endpoint ([#168](https://github.com/slotmirror/slotmirror/issues/168)) ([b77be65](https://github.com/slotmirror/slotmirror/commit/b77be6548548010062068c77eea898328f50fb99))

## [0.5.1](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.5.0...slotmirror-v0.5.1) (2026-11-26)


### Bug fixes

* **mirroring:** name the all-events row of a calendar that is no longer a source ([#139](https://github.com/slotmirror/slotmirror/issues/139)) ([32adbd6](https://github.com/slotmirror/slotmirror/commit/32adbd6d67c8b4ebee505187172028351122c0de))

## [0.5.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.4.0...slotmirror-v0.5.0) (2026-11-25)


### Features

* **rules:** carry a category and tentative for all events of a source calendar ([#137](https://github.com/slotmirror/slotmirror/issues/137)) ([fdcf132](https://github.com/slotmirror/slotmirror/commit/fdcf13229520c89afe734de6a580eb4c87d483e2))

## [0.4.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.3.0...slotmirror-v0.4.0) (2026-11-24)


### Features

* **rules:** carry chosen source categories onto mirrored blocks ([#120](https://github.com/slotmirror/slotmirror/issues/120)) ([76c507b](https://github.com/slotmirror/slotmirror/commit/76c507bded5b973b38c99a2cf95d2554ba02e7ea))
* **rules:** show carried copies from google as tentative in outlook ([#123](https://github.com/slotmirror/slotmirror/issues/123)) ([a9ddb6d](https://github.com/slotmirror/slotmirror/commit/a9ddb6d797952c20df4a3edd2f0e4f7df6ecef8b))


### Bug fixes

* **ui:** let the frame fill the window and dock the panel at its edge ([#122](https://github.com/slotmirror/slotmirror/issues/122)) ([8bbae8f](https://github.com/slotmirror/slotmirror/commit/8bbae8f305d8598b593d799d6aca013222ad05e3))


### Documentation

* note the asset folder for deployments with their own config ([#121](https://github.com/slotmirror/slotmirror/issues/121)) ([0ea7471](https://github.com/slotmirror/slotmirror/commit/0ea74719cae173b6c48ba38ea7a9d82debd3cb01))
* show the new interface in the screenshots and the demo ([#119](https://github.com/slotmirror/slotmirror/issues/119)) ([8d99507](https://github.com/slotmirror/slotmirror/commit/8d9950774857b7096cbeade79a2879c665c08a51))

## [0.3.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.2.0...slotmirror-v0.3.0) (2026-11-23)


### Features

* **ui:** redesign the app pages and serve them at the root ([#112](https://github.com/slotmirror/slotmirror/issues/112)) ([683537c](https://github.com/slotmirror/slotmirror/commit/683537c94d604f0d0f4f5fd39a4c776dfd23bc25))

## [0.2.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-v0.1.0...slotmirror-v0.2.0) (2026-11-22)


### Features

* **consent:** frame the app consent as a step outside the app ([#100](https://github.com/slotmirror/slotmirror/issues/100)) ([435963a](https://github.com/slotmirror/slotmirror/commit/435963a2e202e95aec22f3beb59e08033e5772a7))
* **mcp:** add list_events for events across all source calendars ([#114](https://github.com/slotmirror/slotmirror/issues/114)) ([74bee96](https://github.com/slotmirror/slotmirror/commit/74bee96d2c914ed3665a8848e3f37fe2af747cc3))
* **node:** add the SQLite registry database ([#91](https://github.com/slotmirror/slotmirror/issues/91)) ([0785aa1](https://github.com/slotmirror/slotmirror/commit/0785aa1a61b1ae14e2abf447eb7611f89cad11d1))
* **telemetry:** log structured events with a request id through a runtime port ([#102](https://github.com/slotmirror/slotmirror/issues/102)) ([8561839](https://github.com/slotmirror/slotmirror/commit/8561839710193b493734ccb832c267837fc0a760))
* **website:** add an imprint and a privacy notice for slotmirror.com ([#93](https://github.com/slotmirror/slotmirror/issues/93)) ([2e9f867](https://github.com/slotmirror/slotmirror/commit/2e9f867d5041955729ba6fe9ca7c84d9e0b25c24))
* **website:** rebuild the home page around trust, setup effort and the waitlist ([#101](https://github.com/slotmirror/slotmirror/issues/101)) ([5f154f3](https://github.com/slotmirror/slotmirror/commit/5f154f308e6613fa020c1daf2b068db2a2e2a4ad))
* **website:** redesign the home page around a live demo and showcase cards ([#92](https://github.com/slotmirror/slotmirror/issues/92)) ([ebb2623](https://github.com/slotmirror/slotmirror/commit/ebb2623b21f8d804aea11120c464f9483841e07e))


### Bug fixes

* **auth:** redirect after sign-out when the body cannot be read ([#116](https://github.com/slotmirror/slotmirror/issues/116)) ([652f769](https://github.com/slotmirror/slotmirror/commit/652f769532e0e7d087e65e9b98ba09b7f2f4d4b7))
* **calendars:** skip a calendar that does not fit the schema and read every page ([#99](https://github.com/slotmirror/slotmirror/issues/99)) ([945ca93](https://github.com/slotmirror/slotmirror/commit/945ca93d8431039de1f9e5acbe2a3af5b74e1e18))
* **consent:** add the language switch to the consent page ([#117](https://github.com/slotmirror/slotmirror/issues/117)) ([30be104](https://github.com/slotmirror/slotmirror/commit/30be1040eab9b6785780fc95b50410b61fadab3f))
* **graph:** accept a calendar whose owner is null ([#97](https://github.com/slotmirror/slotmirror/issues/97)) ([af06cb9](https://github.com/slotmirror/slotmirror/commit/af06cb9e9b96fad7475f55fc50e2403fdc90b468))
* **log:** log why listing calendars failed inside the account instance ([#96](https://github.com/slotmirror/slotmirror/issues/96)) ([96a464c](https://github.com/slotmirror/slotmirror/commit/96a464c0c99a2c705b4efb5211892043d736f196))
* **log:** name the code and path of a schema error in error logs ([#95](https://github.com/slotmirror/slotmirror/issues/95)) ([c55c012](https://github.com/slotmirror/slotmirror/commit/c55c0127c006b7cfdd7ae091f742f4ece8ed1907))
* **release:** ignore release-please files in oxfmt and read the version in tests ([#86](https://github.com/slotmirror/slotmirror/issues/86)) ([679cdba](https://github.com/slotmirror/slotmirror/commit/679cdbaa38c61aa616b396ebf28dc042e8400e55))
* **settings:** keep each rule's private mark when the switch is off ([#113](https://github.com/slotmirror/slotmirror/issues/113)) ([48ff7b1](https://github.com/slotmirror/slotmirror/commit/48ff7b1f4910ffabded4a24feb7ebf0bc340b9b7))


### Documentation

* **license:** drop license-mit and link the mit text at its last commit ([#98](https://github.com/slotmirror/slotmirror/issues/98)) ([994401c](https://github.com/slotmirror/slotmirror/commit/994401c55e68fd66f8df2a3cbc708547d363add5))

## 0.1.0 (2026-11-06)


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
* **editor:** rebuild the rules editor with account working hours and a buffer per source ([#31](https://github.com/slotmirror/slotmirror/issues/31)) ([d3fc789](https://github.com/slotmirror/slotmirror/commit/d3fc78906fabdc0818dc1a568ab24956165978ff))
* **feeds:** add a private free/busy ics feed per user ([#18](https://github.com/slotmirror/slotmirror/issues/18)) ([6dfa738](https://github.com/slotmirror/slotmirror/commit/6dfa738a4a38390e41cf249ae0bd762625b96958))
* **google:** add google calendar through provider adapters ([ba302e0](https://github.com/slotmirror/slotmirror/commit/ba302e09907b386823169caea86afc4bd4b7fe26))
* load tests with simulated calendars, a source cache, and a view for many accounts ([272f1da](https://github.com/slotmirror/slotmirror/commit/272f1da9ddd3b424ee39d1423904dbc3fa18e08c))
* **mcp:** add a read-only MCP endpoint with personal API tokens ([#71](https://github.com/slotmirror/slotmirror/issues/71)) ([b6ad523](https://github.com/slotmirror/slotmirror/commit/b6ad523846feff617e8ce2df7789d15e35565706))
* **mcp:** connect MCP clients with the user's sign-in over OAuth ([#76](https://github.com/slotmirror/slotmirror/issues/76)) ([0036d4e](https://github.com/slotmirror/slotmirror/commit/0036d4e47e319522eb6a3f9cd4e175f3ff997920))
* offboarding with SCIM, account deletion and shorter sessions ([05f504d](https://github.com/slotmirror/slotmirror/commit/05f504d9d3d10eaff899cec0cda6090f9fe48973))
* **offboarding:** keep each removal as a tombstone and show what is left ([#59](https://github.com/slotmirror/slotmirror/issues/59)) ([f537fec](https://github.com/slotmirror/slotmirror/commit/f537feccd9ddf6e59e27be1956b01a2ad776c0c0))
* **rules:** add rule page with preview and manual run ([0646d31](https://github.com/slotmirror/slotmirror/commit/0646d3183b9accefe8c2a9a0311e74b1585303ee))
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
* **ui:** add account colours and a configurable block colour per direction ([73724fc](https://github.com/slotmirror/slotmirror/commit/73724fc711c2882e3a27e8585677041a4b3b4707))
* **ui:** choose several source calendars per account ([b317d22](https://github.com/slotmirror/slotmirror/commit/b317d22d71bfeae01f9d4228d6b366aaf625212c))
* **ui:** edit a source card without page reloads ([c2d8119](https://github.com/slotmirror/slotmirror/commit/c2d8119e9285d3885cd1387d3dcdb87fbeb1b534))
* **ui:** first steps and a quick start for new users ([933516c](https://github.com/slotmirror/slotmirror/commit/933516c8a47c289282e2f745ae554d348d84be9d))
* **ui:** keep the overview next to the editor and remove blocks in the background ([4e863f2](https://github.com/slotmirror/slotmirror/commit/4e863f25b0a5c1690a6edcfae4f9fa645b523521))
* **ui:** let users rename accounts ([052dc82](https://github.com/slotmirror/slotmirror/commit/052dc82354d00eb9de918010c680f73475e27bb8))
* **ui:** local times, quieter disconnect with confirmation, rules on the home page ([4d46791](https://github.com/slotmirror/slotmirror/commit/4d4679142b352066817a8c2baef578fd639c3b16))
* **ui:** move the navigation into a sidebar and fix the setup traps ([#52](https://github.com/slotmirror/slotmirror/issues/52)) ([6179db2](https://github.com/slotmirror/slotmirror/commit/6179db2d8f9b9c6b4431aeb2592012f2e695984a))
* **ui:** open the account settings inline instead of as a popup ([#68](https://github.com/slotmirror/slotmirror/issues/68)) ([d55ca6c](https://github.com/slotmirror/slotmirror/commit/d55ca6c0a505727c5cebfcbea256f0a29ca07951))
* **ui:** replace the rule list with a calendar editor ([9ac1d60](https://github.com/slotmirror/slotmirror/commit/9ac1d609df41680edde9f18886f698e4e5e6804f))
* **ui:** save all editor changes with one button for the page ([46c987e](https://github.com/slotmirror/slotmirror/commit/46c987efb08f71fac59f0ebbe707a4bceb0db9c8))
* **ui:** settings for all calendars, phone layout, one page width ([335f896](https://github.com/slotmirror/slotmirror/commit/335f896b3334b3597b5dad964a42e90f02d492ac))
* **ui:** show the build version in the footer ([#39](https://github.com/slotmirror/slotmirror/issues/39)) ([799dead](https://github.com/slotmirror/slotmirror/commit/799dead08bd13ffa12f6e1d3c286bf742a7ac125))
* **waitlist:** add a waitlist worker and a website form with double opt-in ([#38](https://github.com/slotmirror/slotmirror/issues/38)) ([8cd8815](https://github.com/slotmirror/slotmirror/commit/8cd88151777f3f7c5f403e2856f1728ed1e16ab1))
* **website:** add an Astro and Starlight site with docs, guides and changelog ([6187242](https://github.com/slotmirror/slotmirror/commit/61872427cf6baa431881484589fe2a7f16dfe423))
* **website:** add german versions of the guides ([#77](https://github.com/slotmirror/slotmirror/issues/77)) ([dcef44f](https://github.com/slotmirror/slotmirror/commit/dcef44f42ea690028948e846f243aa071865356c))
* **website:** build the home page from the c2 design ([df96d6f](https://github.com/slotmirror/slotmirror/commit/df96d6f8d9cd639af74ffc41d55487ebc092a60c))
* **website:** let the demo move the meeting in every calendar ([67b3f13](https://github.com/slotmirror/slotmirror/commit/67b3f1354b4e01ea1ce1b0a5e4f249f5a972ef6a))
* **website:** rank the home page call to action and drop the unmeasured speed claim ([#46](https://github.com/slotmirror/slotmirror/issues/46)) ([ff06633](https://github.com/slotmirror/slotmirror/commit/ff0663302e395ade6f2c6634a1a47c55b79ec858))
* **website:** serve the website from Cloudflare and measure it with cookieless PostHog ([#37](https://github.com/slotmirror/slotmirror/issues/37)) ([b2f8b56](https://github.com/slotmirror/slotmirror/commit/b2f8b56105348f9a6d0f02eb05a856daa254ea5c))
* **website:** show the colours in the editor screenshot and the docs link on phones ([cf8a6e5](https://github.com/slotmirror/slotmirror/commit/cf8a6e536acc5cd2e59233387b91ce05caf16e5d))


### Bug fixes

* **audit:** record failed manual runs, not only alarm runs ([a94f2cb](https://github.com/slotmirror/slotmirror/commit/a94f2cb425ba9ecc714594c04037033c8f8de05a))
* **compare:** stop a comparison when its owner no longer has access ([#63](https://github.com/slotmirror/slotmirror/issues/63)) ([2a428b7](https://github.com/slotmirror/slotmirror/commit/2a428b7e624969ce14208ef8d32fce30882df1f4))
* **config:** keep dashboard settings across deploys ([#40](https://github.com/slotmirror/slotmirror/issues/40)) ([2e9f347](https://github.com/slotmirror/slotmirror/commit/2e9f347ab52ff863bd520a8c9ed6bb5ee3c957af))
* **editor:** let users turn a direction off when the target is read-only ([#24](https://github.com/slotmirror/slotmirror/issues/24)) ([15a5b4e](https://github.com/slotmirror/slotmirror/commit/15a5b4e4d801fb118c7842a96e1d00a639b7eecf))
* **editor:** re-create lost group rules and survive concurrent saves ([#27](https://github.com/slotmirror/slotmirror/issues/27)) ([037376c](https://github.com/slotmirror/slotmirror/commit/037376cf8bbb165caa5e527b6d0d93dfad5ba6e7))
* **editor:** save all changes or none, and fix stale status, names and copy ([#28](https://github.com/slotmirror/slotmirror/issues/28)) ([8feec37](https://github.com/slotmirror/slotmirror/commit/8feec371503db763efbc1ef3220b1740551f6340))
* **editor:** save settings in one batch and queue trims once per account ([#30](https://github.com/slotmirror/slotmirror/issues/30)) ([f45647e](https://github.com/slotmirror/slotmirror/commit/f45647e8c124c49ec105cd4788819810a5b592da))
* **logs:** keep provider error descriptions out of logs ([#29](https://github.com/slotmirror/slotmirror/issues/29)) ([6352ab3](https://github.com/slotmirror/slotmirror/commit/6352ab3c33da823ac5d21cceceffb59bcba9d63c))
* **rules:** offer only own calendars as targets and allow a 365-day window ([0f0d189](https://github.com/slotmirror/slotmirror/commit/0f0d189b2bce6bae3c77ebe60174d0e8fdae6017))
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
* **alerts:** show how one healthchecks.io check takes both secrets ([#70](https://github.com/slotmirror/slotmirror/issues/70)) ([d1fcb75](https://github.com/slotmirror/slotmirror/commit/d1fcb75ac995b915d944b67ad6088b39d0b80c88))
* describe provider rate limits and the call queue ([61564a2](https://github.com/slotmirror/slotmirror/commit/61564a2257a4b37008725f01254230b3361ef040))
* describe the hourly full sync and the self-service data deletion ([83a5389](https://github.com/slotmirror/slotmirror/commit/83a5389d2998afe0c65254d06377a0bca30f01b7))
* **design:** add the github social preview image ([1752a7f](https://github.com/slotmirror/slotmirror/commit/1752a7f8011f4cfed2caa4a1d26c9becb4f215bf))
* **design:** point the social preview source at repo paths ([5482d06](https://github.com/slotmirror/slotmirror/commit/5482d0637913470bafe206e427c5753fe27113f5))
* **license:** relicense to agpl-3.0 and add a contributor license agreement ([#36](https://github.com/slotmirror/slotmirror/issues/36)) ([3ead4bf](https://github.com/slotmirror/slotmirror/commit/3ead4bf2d540ac7d97fcd4b204b2476c11dcc4bf))
* point repo links to the slotmirror organization ([#85](https://github.com/slotmirror/slotmirror/issues/85)) ([10e63ea](https://github.com/slotmirror/slotmirror/commit/10e63ea56ed56bfd7064e376f9fe04a760c9ca99))
* **quickstart:** deploy first, then OAuth app, then secrets ([#44](https://github.com/slotmirror/slotmirror/issues/44)) ([b63e4c5](https://github.com/slotmirror/slotmirror/commit/b63e4c5c17559b042cb5f4f5857248136e33f17f))
* **readme:** add coffee link, ci badges and support footer ([b7387fd](https://github.com/slotmirror/slotmirror/commit/b7387fdc062a22b0df755a297712b9da70b56e48))
* **readme:** point to the provider guides and list what setup needs ([#48](https://github.com/slotmirror/slotmirror/issues/48)) ([18a4026](https://github.com/slotmirror/slotmirror/commit/18a40267ab1cea9966a3cf8f099c57536f6a0a90))
* rewrite the readme for the launch ([710b5ad](https://github.com/slotmirror/slotmirror/commit/710b5adf32524e6f35e9a16c885da45313de1ef0))
* **sync:** warn that short graph field lists drop the marker ([85834a1](https://github.com/slotmirror/slotmirror/commit/85834a1cfe9b161ed975923a4791dad9777e9a56))
* **upgrade:** add a guide to update a deployment and go back ([#45](https://github.com/slotmirror/slotmirror/issues/45)) ([7a13a47](https://github.com/slotmirror/slotmirror/commit/7a13a47ed3114720cf09c3dbe70fe4978d009caa))
* **website:** add a guide on self-hosted calendar sync ([#73](https://github.com/slotmirror/slotmirror/issues/73)) ([cdb51ff](https://github.com/slotmirror/slotmirror/commit/cdb51ffd009dcd63676004dd849b1a2b00e86f6e))
* **website:** explain in each guide why the built-in calendar options fall short ([#74](https://github.com/slotmirror/slotmirror/issues/74)) ([b59da15](https://github.com/slotmirror/slotmirror/commit/b59da15612fa01f91fcbbdda77f886eb4199a1ad))
* **website:** give pages titles and descriptions that match what people search for ([#75](https://github.com/slotmirror/slotmirror/issues/75)) ([f9c05b9](https://github.com/slotmirror/slotmirror/commit/f9c05b97c2d9023aa3c3127cec1542d5c55c9d49))
