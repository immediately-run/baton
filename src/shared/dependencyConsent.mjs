/** The route the target's owners use to consent to a dependency. */
export const consentAsk = (target, dependent) =>
  `${target} is less visible than ${dependent}, and its owners have not consented — they consent with POST /v1/owner/${target}/dependency-consents {repository: "${dependent}", confirm: true} (B-113)`;
