import { Navigate, Route, Routes } from "react-router-dom";
import BoxxPage from "./pages/BoxxPage";
import CharacterPage from "./pages/CharacterPage";
import HomePage from "./pages/HomePage";
import LandingPage from "./pages/LandingPage";
import NotesPanel from "./pages/NotesPanel";
import NotFoundPage from "./pages/NotFoundPage";
import BooyahPanel from "./pages/BooyahPanel";
import PlayersPanel from "./pages/PlayersPanel";
import FramesPanel from "./pages/FramesPanel";
import StagesPanel from "./pages/StagesPanel";
import VodsPanel from "./pages/VodsPanel";

export default function App() {
  return (
    <Routes>
      <Route index element={<LandingPage />} />
      <Route path="notes" element={<HomePage />} />
      <Route path="b0xx" element={<BoxxPage />} />
      <Route path=":slug" element={<CharacterPage />}>
        <Route index element={<NotesPanel />} />
        <Route path="notes" element={<NotesPanel />} />
        <Route path="frames" element={<FramesPanel />} />
        <Route path="players" element={<PlayersPanel />} />
        <Route path="vods" element={<VodsPanel />} />
        <Route path="booyah" element={<BooyahPanel />} />
        <Route path="stages" element={<StagesPanel />} />
        <Route path="vs/:opp" element={<Navigate to=".." replace />} />
        <Route path="*" element={<Navigate to="/404" replace />} />
      </Route>
      <Route path="404" element={<NotFoundPage />} />
      <Route path="*" element={<Navigate to="/404" replace />} />
    </Routes>
  );
}
