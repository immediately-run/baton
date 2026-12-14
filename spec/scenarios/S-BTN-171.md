---
title: "S-BTN-171 a dependency cycle is refused"
description: "A board post whose live tickets depend on each other in a loop, or on themselves, is refused invalid-params naming the loop once, with nothing stored; a diamond and an edge to a closed ticket are accepted."
section: "§3"
order: 30
---
A board post whose live tickets depend on each other in a loop, or on themselves, is refused `invalid-params` naming the loop once, with nothing stored; a diamond and an edge to a closed ticket are accepted.

**Rules:** §4.4
