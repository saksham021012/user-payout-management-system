// FakeGatewayClient: stands in for the real payout processor. Just logs
// and resolves — "accepted, will call back later" — since the real
// gateway's callback is simulated separately via the webhook route rather
// than fired automatically from here.
export class FakeGatewayClient {
  /** @type {import("./paymentGatewayClient.js").PaymentGatewayClient["initiate"]} */
  async initiate(withdrawal) {
    console.log(`[fake gateway] accepted withdrawal ${withdrawal.id} for ${withdrawal.amount}`);
  }
}

// stateless — safe to share one instance
export const fakeGatewayClient = new FakeGatewayClient();
