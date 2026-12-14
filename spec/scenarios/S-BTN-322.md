---
title: "S-BTN-322 one session per tab, its role chosen after sign-in"
description: "An email ACCESS_IDENTITIES binds to an administrator key and an owner key signs in: {access: true} answers choose with both and sets no cookie; {access: true, key} opens that key's session; a second tab signs in as the other key, the cookie's value changes and both sessions follow it, and each tab's requests act as its own session's role; the cookie without Baton-Session and a Baton-Session bound to another browser's cookie are unauthenticated, and a request with the replaced cookie value ends both sessions; logging one tab out leaves the other's, and {all: true} ends both and clears the cookie; an email bound to one key opens it without a choice; a key the email does not open is unauthenticated."
section: "§11"
order: 510
---
An email `ACCESS_IDENTITIES` binds to an administrator key and an owner key signs in: `{access: true}` answers `choose` with both and sets no cookie; `{access: true, key}` opens that key's session; a second tab signs in as the other key, the cookie's value changes and both sessions follow it, and each tab's requests act as its own session's role; the cookie without `Baton-Session` and a `Baton-Session` bound to another browser's cookie are `unauthenticated`, and a request with the replaced cookie value ends both sessions; logging one tab out leaves the other's, and `{all: true}` ends both and clears the cookie; an email bound to one key opens it without a choice; a `key` the email does not open is `unauthenticated`.

**Rules:** R-BTN-155, R-BTN-16
