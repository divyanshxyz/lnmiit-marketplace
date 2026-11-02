// Chats hub (S7, D-10) — route-mount placeholder from 05-04 Task 1 so the
// /chats guard + shell assertions run before the query layer exists. 05-04
// Task 3 fills this page with the D-10 row anatomy and the E3 state matrix
// (skeletons, network Alert, empty state) over the useChatRooms read.
export function ChatsHubPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      <h1 className="font-heading text-xl font-semibold">Chats</h1>
    </main>
  );
}
