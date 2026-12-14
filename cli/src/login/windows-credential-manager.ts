import { checkKey, decode, encode, failure, KEYCHAIN_TIMEOUT_MS, SERVICE } from "./keychains.ts";
import {
  StoreBlocked,
  StoreFailed,
  StoreUnavailable,
  type ProcessRunner,
  type SecretStore,
} from "./ports.ts";

/**
 * The Windows Credential Manager, through Windows PowerShell 5.1 (`powershell.exe`, part of every
 * Windows since 7; PowerShell 7 is not needed). PowerShell has no cmdlet for the store, so the
 * script calls `CredWriteW`, `CredReadW` and `CredDeleteW` of advapi32 through `Add-Type` (P/Invoke).
 * `cmdkey` cannot read a credential and takes the password as an argument.
 *
 * The script text holds no secret; it goes in `-EncodedCommand`. The target name and the value go
 * over standard input, one per line, with the value base64-encoded, so that no argument or
 * environment variable holds the sign-in. The entry is a generic credential (CRED_TYPE_GENERIC)
 * with local-machine persistence (CRED_PERSIST_LOCAL_MACHINE), as in go-keyring and its wincred code.
 */

/** CRED_MAX_CREDENTIAL_BLOB_SIZE is 5*512 bytes (CREDENTIALW, Microsoft Learn). */
export const BLOB_LIMIT = 2560;
/** The exit code of the script for ERROR_NOT_FOUND (1168), the same as `security` uses. */
const NOT_FOUND = 44;
/**
 * The script cannot call the store: PowerShell is not in FullLanguage mode (AppLocker or WDAC
 * put it in ConstrainedLanguage, where `Add-Type` cannot compile C# or call Win32), or `Add-Type`
 * failed. Learn: about_Language_Modes.
 */
const NO_PINVOKE = 45;
/**
 * ERROR_NO_SUCH_LOGON_SESSION (1312): the logon session has no credential set. CredRead and
 * CredWrite return it for a network logon, such as an SSH session with a key. Learn: CredReadW.
 */
const NO_CREDENTIAL_SET = 46;
const NO_CREDENTIAL_SET_CODE = 1312;

const PINVOKE = `
using System;
using System.Runtime.InteropServices;
public static class SlotmirrorCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist;
    public uint AttributeCount; public IntPtr Attributes; public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWrite(ref CREDENTIAL credential, uint flags);
  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDelete(string target, uint type, uint flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr buffer);

  public static int Write(string target, byte[] blob) {
    IntPtr memory = Marshal.AllocHGlobal(blob.Length);
    try {
      Marshal.Copy(blob, 0, memory, blob.Length);
      CREDENTIAL credential = new CREDENTIAL();
      credential.Type = 1;
      credential.TargetName = target;
      credential.UserName = "slotmirror";
      credential.CredentialBlobSize = (uint)blob.Length;
      credential.CredentialBlob = memory;
      credential.Persist = 2;
      return CredWrite(ref credential, 0) ? 0 : Marshal.GetLastWin32Error();
    } finally {
      Marshal.FreeHGlobal(memory);
    }
  }

  public static int Read(string target, out string base64) {
    base64 = null;
    IntPtr pointer;
    if (!CredRead(target, 1, 0, out pointer)) return Marshal.GetLastWin32Error();
    try {
      CREDENTIAL credential = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
      byte[] blob = new byte[credential.CredentialBlobSize];
      if (blob.Length > 0) Marshal.Copy(credential.CredentialBlob, blob, 0, blob.Length);
      base64 = Convert.ToBase64String(blob);
      return 0;
    } finally {
      CredFree(pointer);
    }
  }

  public static int Delete(string target) {
    return CredDelete(target, 1, 0) ? 0 : Marshal.GetLastWin32Error();
  }
}`;

/** One script per call. Line 1 of stdin is the target name; a write adds the base64 value. */
function script(body: string): string {
  return `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { exit ${NO_PINVOKE} }
try {
try {
Add-Type -TypeDefinition @'${PINVOKE}
'@
} catch { exit ${NO_PINVOKE} }
$target = [Console]::In.ReadLine()
${body}
} catch {
[Console]::Error.WriteLine($_.Exception.Message)
exit 1
}
exit 0`;
}

const fail = (call: string) =>
  `throw ('{0} failed: {1}' -f '${call}', (New-Object System.ComponentModel.Win32Exception $code).Message)`;

const SCRIPTS = {
  get: script(`$text = $null
$code = [SlotmirrorCredential]::Read($target, [ref]$text)
if ($code -eq 1168) { exit ${NOT_FOUND} }
if ($code -eq ${NO_CREDENTIAL_SET_CODE}) { exit ${NO_CREDENTIAL_SET} }
if ($code -ne 0) { ${fail("CredReadW")} }
[Console]::Out.Write($text)`),
  set: script(`$blob = [Convert]::FromBase64String([Console]::In.ReadLine())
$code = [SlotmirrorCredential]::Write($target, $blob)
if ($code -eq ${NO_CREDENTIAL_SET_CODE}) { exit ${NO_CREDENTIAL_SET} }
if ($code -ne 0) { ${fail("CredWriteW")} }`),
  delete: script(`$code = [SlotmirrorCredential]::Delete($target)
if ($code -eq 1168) { exit ${NOT_FOUND} }
if ($code -eq ${NO_CREDENTIAL_SET_CODE}) { exit ${NO_CREDENTIAL_SET} }
if ($code -ne 0) { ${fail("CredDeleteW")} }`),
} as const;

/** `-EncodedCommand` takes the script as base64 of UTF-16LE text. */
function encodeCommand(text: string): string {
  let binary = "";
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    binary += String.fromCharCode(unit & 0xff, unit >> 8);
  }
  return btoa(binary);
}

const COMMANDS = {
  get: encodeCommand(SCRIPTS.get),
  set: encodeCommand(SCRIPTS.set),
  delete: encodeCommand(SCRIPTS.delete),
} as const;

/**
 * `powershell` is the absolute path of `powershell.exe`: a bare name could start a program of the
 * current folder. `service` is a parameter only for the integration test.
 */
export function windowsCredentialManager(
  run: ProcessRunner,
  powershell: string,
  service = SERVICE,
): SecretStore {
  const name = "the Windows Credential Manager";
  const call = async (operation: keyof typeof COMMANDS, key: string, value?: string) => {
    const input = `${service}:${key}\n${value === undefined ? "" : `${value}\n`}`;
    const result = await run(
      powershell,
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", COMMANDS[operation]],
      { timeoutMs: KEYCHAIN_TIMEOUT_MS, input },
    );
    if (result.kind === "missing") throw new StoreUnavailable(`${powershell} is missing.`);
    if (result.kind === "exited" && result.code === NO_PINVOKE) {
      throw new StoreBlocked(
        `${name} cannot be used here: PowerShell runs in constrained language mode (AppLocker or WDAC), ` +
          "which blocks the call. Use --insecure-storage or set SLOTMIRROR_TOKEN.",
      );
    }
    if (result.kind === "exited" && result.code === NO_CREDENTIAL_SET) {
      throw new StoreBlocked(
        `${name} has no credential set for this Windows session (a network logon, such as an SSH ` +
          "session with a key). Use --insecure-storage or set SLOTMIRROR_TOKEN.",
      );
    }
    return result;
  };
  return {
    name,
    async get(key) {
      checkKey(key);
      const result = await call("get", key);
      if (result.kind === "exited" && result.code === 0)
        return decode(name, key, result.stdout, true);
      if (result.kind === "exited" && result.code === NOT_FOUND) return undefined;
      throw failure(name, "read the sign-in", result);
    },
    async set(key, value) {
      checkKey(key);
      const bytes = new TextEncoder().encode(value).length;
      if (bytes > BLOB_LIMIT) {
        throw new StoreFailed(
          `The sign-in is too long for ${name} (${bytes} of ${BLOB_LIMIT} bytes).`,
        );
      }
      const result = await call("set", key, encode(value));
      if (result.kind === "exited" && result.code === 0) return;
      throw failure(name, "store the sign-in", result);
    },
    async delete(key) {
      checkKey(key);
      const result = await call("delete", key);
      if (result.kind === "exited" && result.code === 0) return true;
      if (result.kind === "exited" && result.code === NOT_FOUND) return false;
      throw failure(name, "delete the sign-in", result);
    },
  };
}
