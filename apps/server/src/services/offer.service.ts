import type { Message } from "@lnm/shared";

// 05-02 RED scaffold — signatures only. GREEN replaces these bodies with the real
// CHAT-03 implementation (D-07 supersede makeOffer, the D-01/D-02/D-03 accept
// transaction, recipient-only decline). Throwing bodies keep the suite LOADING so the
// RED run's failures land on the planned assertions, never on import/build faults
// (tdd.md #3770: a load failure asserts nothing and cannot authorize GREEN).

export async function makeOffer(
  _userId: string,
  _roomId: string,
  _amount: number,
): Promise<Message> {
  throw new Error("offer.service: not implemented (05-02 GREEN pending)");
}

export async function acceptOffer(
  _userId: string,
  _roomId: string,
  _offerId: string,
): Promise<{ ok: true }> {
  throw new Error("offer.service: not implemented (05-02 GREEN pending)");
}

export async function declineOffer(
  _userId: string,
  _roomId: string,
  _offerId: string,
): Promise<{ ok: true }> {
  throw new Error("offer.service: not implemented (05-02 GREEN pending)");
}
