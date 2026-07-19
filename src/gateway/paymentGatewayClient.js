// PaymentGatewayClient: the contract WithdrawalService depends on instead
// of a concrete payout-processor SDK, so the real gateway can be swapped in
// later (or mocked in tests) without touching business logic. Duck-typed,
// same as the payout strategies — any object with an `initiate` method
// satisfies it.

/**
 * @typedef {Object} PaymentGatewayClient
 * @property {(withdrawal: object) => Promise<void>} initiate
 *   Hands a withdrawal off to the external payout processor. Resolves once
 *   the gateway has *accepted* the request, not once money has moved — the
 *   actual outcome arrives later via a callback.
 */
