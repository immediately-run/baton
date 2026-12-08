// index.ts — the screens that are built: ONE LINE PER SCREEN, exporting the screen's component
// under its id in `src/core/screens.ts` (the router reads this module's exports by that id; a
// screen with no line here draws "not built yet"). To add a screen, add its line — nothing else
// in the shell changes:
//
//   export { BoardScreen as 'arena/board' } from './board/BoardScreen';
//
// Keep the lines in `screens.ts`'s order. The component's props are `ScreenProps`
// (./contract.ts); the contract is README.md beside this file.
export { RootScreen as 'root' } from './root/RootScreen';
export { BoardScreen as 'arena/board' } from './board/BoardScreen';
export { TicketsScreen as 'arena/tickets' } from './tickets/TicketsScreen';
export { TicketPage as 'arena/tickets/{ticket}' } from './tickets/TicketPage';
export { GoalsScreen as 'arena/goals' } from './goals/GoalsScreen';
export { CoursesScreen as 'arena/courses' } from './courses/CoursesScreen';
export { CoursePage as 'arena/courses/{course}' } from './courses/CoursePage';
export { RunnersScreen as 'arena/runners' } from './runners/RunnersScreen';
export { RunnerScreen as 'arena/runners/{runner}' } from './runners/RunnerScreen';
export { GrantsScreen as 'arena/grants' } from './credentials/CredentialScreens';
export { OwnersScreen as 'arena/owners' } from './credentials/CredentialScreens';
export { TokensScreen as 'arena/tokens' } from './credentials/CredentialScreens';
export { McpKeysScreen as 'arena/mcp-keys' } from './credentials/CredentialScreens';
export { SyncKeysScreen as 'arena/sync-keys' } from './credentials/CredentialScreens';
export { PolicyScreen as 'arena/policy' } from './governance/GovernanceScreens';
export { SettingsScreen as 'arena/settings' } from './governance/GovernanceScreens';
export { BarsScreen as 'arena/bars' } from './governance/GovernanceScreens';
export { ConsentsScreen as 'arena/consents' } from './governance/GovernanceScreens';
export { ConditionsScreen as 'arena/conditions' } from './conditions/ConditionsScreen';
export { ConditionScreen as 'arena/conditions/{condition}' } from './conditions/ConditionScreen';
export { AttestationsScreen as 'arena/attestations' } from './attestations/AttestationsScreen';
export { SyncScreen as 'arena/sync' } from './sync/SyncScreen';
export { RegistryScreen as 'tenant/arenas' } from './tenant/TenantScreens';
export { InstancesScreen as 'tenant/instances' } from './tenant/TenantScreens';
export { ResourcesScreen as 'tenant/resources' } from './tenant/TenantScreens';
export { CapacitiesScreen as 'tenant/capacities' } from './tenant/TenantScreens';
export { InstanceSettingsScreen as 'tenant/settings' } from './tenant/TenantScreens';
export { StateScreen as 'tenant/state' } from './tenant/TenantScreens';
export { SessionsScreen as 'tenant/sessions' } from './tenant/TenantScreens';
