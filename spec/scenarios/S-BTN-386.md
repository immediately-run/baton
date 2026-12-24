---
title: "S-BTN-386 a host-routed forge"
description: "With BATON_GITHUB_API_URL set to a base URL with a path and BATON_GITHUB_TOKEN_FILE set, the fact adapter's requests for a github.com repository, its later pages, and a request's PR opening go under that base URL with the file's token, and a 5,000-an-hour rate header from it gives the 500-request budget."
section: "§3"
order: 140
---
With `BATON_GITHUB_API_URL` set to a base URL with a path and `BATON_GITHUB_TOKEN_FILE` set, the fact adapter's requests for a github.com repository, its later pages, and a request's PR opening go under that base URL with the file's token, and a 5,000-an-hour rate header from it gives the 500-request budget. The file replaced between two requests sends the new token. An empty, missing or two-line file fails the request naming the variable, and neither `GH_TOKEN` nor `GITHUB_TOKEN` is sent; so does either variable set without the other, and a base URL that is not `https`. An uncredentialed identity read stays on `api.github.com`, a GitHub Enterprise host is left alone, and `gh` is never run. The runner hands its executor neither variable, a stub whose session environment sets them uses them, the file's content is masked in a leg's output, and the board's links stay under `web_base`.
The runner's brief for either executor API also omits all host forge route variables and
`BATON_TRUSTED_PUSH_URL`. A `builtin` leg's stub uses the host's ordinary route without an inherited
`GH_TOKEN`, and its child environment does not contain `BATON_TRUSTED_PUSH_URL`.
Builtin's route values are masked when named in `mask_env`, and token-file contents remain
masked after rotation. Builtin replay gets no host routes by default; `--env` and `replay_env`
can opt into ordinary routes but cannot pass `BATON_TRUSTED_PUSH_URL`.
An opted-in token file's rotated value is masked in replay stderr and stays masked in the report
even after the file changes again.

**Rules:** R-BTN-369, R-BTN-144, R-BTN-107
