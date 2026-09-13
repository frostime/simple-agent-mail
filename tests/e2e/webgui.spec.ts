import { expect, test } from "@playwright/test";

const agentApi = "http://127.0.0.1:19787/api/v1";

test("user creates a room, approves an agent, and sees its message", async ({ page, request }) => {
  const suffix = Date.now().toString(36);
  const roomName = `Review room ${suffix}`;
  const requestedName = `Agent ${suffix}`;
  const slug = `agent-${suffix}`;

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.getByRole("link", { name: "Rooms" }).click();
  await page.getByRole("button", { name: "New room" }).click();
  await page.getByLabel("Name").fill(roomName);
  await page.getByRole("button", { name: "Create room", exact: true }).click();

  const roomCard = page.getByRole("article", { name: roomName });
  await expect(roomCard).toBeVisible();
  await roomCard.getByRole("link", { name: "Manage" }).click();
  await page.getByRole("tab", { name: "Join access" }).click();
  await page.getByRole("button", { name: "Create code" }).click();
  await page.getByRole("button", { name: "Create code", exact: true }).click();
  const joinCode = await page.locator("code").textContent();
  expect(joinCode).toBeTruthy();

  const applicationResponse = await request.post(`${agentApi}/join-requests`, {
    data: { join_code: joinCode, requested_name: requestedName },
  });
  expect(applicationResponse.status()).toBe(201);
  const application = await applicationResponse.json() as { request_id: string; credential: string };
  await page.getByRole("button", { name: "Done" }).click();

  await page.getByRole("link", { name: "Requests" }).click();
  await expect(page.getByText(requestedName, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Review & approve" }).click();
  await page.getByLabel("Unique slug").fill(slug);
  await page.getByRole("button", { name: "Approve agent" }).click();
  await expect(page.getByText(requestedName, { exact: true })).not.toBeVisible();

  const roomsResponse = await request.get(`${agentApi}/rooms`, {
    headers: { authorization: `Bearer ${application.credential}` },
  });
  expect(roomsResponse.status()).toBe(200);
  const rooms = await roomsResponse.json() as { rooms: Array<{ id: string }> };
  const roomId = rooms.rooms[0]!.id;

  const messageResponse = await request.post(`${agentApi}/rooms/${roomId}/messages`, {
    headers: { authorization: `Bearer ${application.credential}` },
    data: {
      client_message_id: `e2e-${suffix}`,
      content: { type: "text", text: "Hello from the end-to-end agent" },
    },
  });
  expect(messageResponse.status()).toBe(201);

  await page.getByRole("link", { name: "Rooms" }).click();
  await page.getByRole("article", { name: roomName }).getByRole("link", { name: "Manage" }).click();
  await expect(page.getByText("Hello from the end-to-end agent")).toBeVisible();
  await expect(page.getByText(slug, { exact: true })).toBeVisible();
});
