/** Whether npx, bunx or an older pnpm dlx is running a temporary copy that no cohall command points to. */
export const isPackageRunnerPath = (path: string): boolean =>
  /[\\/](_npx|\.?bunx[^\\/]*|dlx)[\\/]/.test(path)
