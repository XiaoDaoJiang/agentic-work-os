export const gitNull = process.platform === 'win32' ? 'NUL' : '/dev/null';
export function gitEnvironment() {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
    ),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: gitNull,
    GIT_TERMINAL_PROMPT: '0',
  };
}
