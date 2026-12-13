#!/usr/bin/env node
// The committed, fetchable counterparts of the packaged standard courses.
import defaults from './baton-cli.mjs';
await defaults.writeStandardSources(undefined, { homeProtocolNeeds: true });
