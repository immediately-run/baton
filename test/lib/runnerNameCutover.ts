/** Seed a runner's last use of a legacy wire name before migration 0205. */
export function seedLegacyRunnerNameUse(sql: SqlStorage, runnerId: number, at: number): void {
  sql.exec('UPDATE runners SET legacy_names_at = ? WHERE id = ?', at, runnerId);
}
