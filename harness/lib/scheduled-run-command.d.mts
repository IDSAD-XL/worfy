// Types of harness/lib/scheduled-run-command.mjs for the tests that import it.

export declare function scheduledRunCommand(command: string, shell?: 'bash' | 'powershell'): string | null
export declare function scheduledCodexCommand(command: string, platform: string): string | null
