# Changelog

## [0.2.1](https://github.com/slotmirror/slotmirror/compare/slotmirror-cli-v0.2.0...slotmirror-cli-v0.2.1) (2026-12-23)


### Bug fixes

* **cli:** wait for a file that windows holds for a moment ([#235](https://github.com/slotmirror/slotmirror/issues/235)) ([984ba12](https://github.com/slotmirror/slotmirror/commit/984ba12613d78b4c1fa8ca26748e648c9e66bb19))

## [0.2.0](https://github.com/slotmirror/slotmirror/compare/slotmirror-cli-v0.1.0...slotmirror-cli-v0.2.0) (2026-12-16)


### Features

* **cli:** add login and logout with oauth and the system keychain ([#216](https://github.com/slotmirror/slotmirror/issues/216)) ([ac95d2c](https://github.com/slotmirror/slotmirror/commit/ac95d2c41e0eb7b38a499d6c0c38af420616c14b))
* **cli:** add the freebusy and free-time commands on the rest api v1 ([#208](https://github.com/slotmirror/slotmirror/issues/208)) ([a086d15](https://github.com/slotmirror/slotmirror/commit/a086d150f0da48706210b0552082d5e16305cd0e))
* **cli:** add the read-only slotmirror cli on the rest api v1 ([#189](https://github.com/slotmirror/slotmirror/issues/189)) ([fe5d648](https://github.com/slotmirror/slotmirror/commit/fe5d64888647c5252d9a6f0bd99986c97e0257be))
* **cli:** add the sync, rule and event write commands on the rest api v1 ([#215](https://github.com/slotmirror/slotmirror/issues/215)) ([50c32b2](https://github.com/slotmirror/slotmirror/commit/50c32b2b6fae9d7f81517c049142b663abfadb47))
* **cli:** store the sign-in in the Windows Credential Manager ([#220](https://github.com/slotmirror/slotmirror/issues/220)) ([7ff2d7a](https://github.com/slotmirror/slotmirror/commit/7ff2d7a1ffbb39b6a87a3dbf768d37d25047aefe))
* **mcp:** add free/busy and free-time tools behind MCP_FREEBUSY_ENABLED ([#200](https://github.com/slotmirror/slotmirror/issues/200)) ([a717c54](https://github.com/slotmirror/slotmirror/commit/a717c54858b46f2cd6607c6a642273bd76d85023))


### Bug fixes

* **cli:** compare enums and consts, sanitize the refresh warning, check logout --url ([#219](https://github.com/slotmirror/slotmirror/issues/219)) ([f7a9947](https://github.com/slotmirror/slotmirror/commit/f7a99471793d15747b99f542198f74581d71ddf1))
* **cli:** follow the measured secret-tool contract and prove it against gnome-keyring in ci ([#222](https://github.com/slotmirror/slotmirror/issues/222)) ([a82fcd2](https://github.com/slotmirror/slotmirror/commit/a82fcd2dd9f0f820e70b51707be69e604752463a))
* **cli:** harden login and logout after review ([#217](https://github.com/slotmirror/slotmirror/issues/217)) ([9152fb0](https://github.com/slotmirror/slotmirror/commit/9152fb080956a64d4bfff205a1d7324349762d93))
* **cli:** hold a pending request so that its timeout abort reaches it ([#202](https://github.com/slotmirror/slotmirror/issues/202)) ([f0c9658](https://github.com/slotmirror/slotmirror/commit/f0c96580d6ed06274c261a3b5a7430f509d553e8))
* **cli:** read every macos keychain write back and prove the store in ci ([#223](https://github.com/slotmirror/slotmirror/issues/223)) ([7a2891e](https://github.com/slotmirror/slotmirror/commit/7a2891e2f38fe73e45fd74490c1864d5da7a1161))
* **cli:** say when a blocked keychain may still hold a sign-in ([#221](https://github.com/slotmirror/slotmirror/issues/221)) ([ae15dcf](https://github.com/slotmirror/slotmirror/commit/ae15dcf99e6963c4274d748bab187eb699034530))
