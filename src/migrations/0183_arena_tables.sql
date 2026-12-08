-- B-358 (R-BTN-88, R-BTN-371, §13): the arena tables say arena. The names an export's sections
-- show outside core — the registry, its owners and its policy log — are renamed; SQLite rewrites
-- the indexes, triggers, views and foreign keys that name them. The `repository_id` columns stay:
-- SQL names no reader outside core sees but as an export's restore data, and a read projects them
-- as `arena_id` (http.ts's arenaNames). An export at schema 182 still imports (ownerState.ts).
ALTER TABLE repositories RENAME TO arenas;
ALTER TABLE repository_owners RENAME TO arena_owners;
ALTER TABLE repository_policies RENAME TO arena_policies;
