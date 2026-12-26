---
title: "S-BTN-471 A finished PR's checks cost no request"
description: "A ticket still live owns merged and closed PRs in a repository whose checks come from workflow runs."
section: "§3"
order: 180
---
A live ticket owns one open PR and more merged and closed PRs than the sync's budget has requests, in a private repository whose check suites the token cannot read. The sync reads the workflow runs of the open PR's head alone and finishes within the budget. The merged and closed PRs' facts carry no checks and keep their commits and verdicts. A sync refused GraphQL reads the same facts, as does one on GitLab or Gitea.

**Rules:** R-BTN-96
