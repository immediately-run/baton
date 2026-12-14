---
title: "S-BTN-318 Access sign-in refusal reasons"
description: "The verifier and POST /v1/login {access: true} distinguish the three verification refusals in R-BTN-155; the front does not forward them."
section: "§11"
order: 640
---
The verifier and `POST /v1/login {access: true}` distinguish the three verification refusals in R-BTN-155; the front does not forward them. Both binding failures return identical `not-bound` replies. None of these replies names the email or sets a cookie. `/login` explains each reason as text, offers a one-time link in every case, and draws the binding explanation if no reason was given.

**Rules:** R-BTN-155, R-BTN-16
