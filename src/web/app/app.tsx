import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/app/app-shell";
import { OverviewPage } from "@/features/overview/overview-page";
import { ParticipantsPage } from "@/features/participants/participants-page";
import { RequestsPage } from "@/features/requests/requests-page";
import { RoomDetailPage } from "@/features/rooms/room-detail-page";
import { RoomsPage } from "@/features/rooms/rooms-page";

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route path="rooms" element={<RoomsPage />} />
        <Route path="rooms/:roomId" element={<RoomDetailPage />} />
        <Route path="requests" element={<RequestsPage />} />
        <Route path="participants" element={<ParticipantsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
