import { Navigate, Route, Routes } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary";
import BoxxPage from "./pages/BoxxPage";
import CharacterPage from "./pages/CharacterPage";
import FramedataPanel from "./pages/FramedataPanel";
import HomePage from "./pages/HomePage";
import LandingPage from "./pages/LandingPage";
import NotesPanel from "./pages/NotesPanel";
import NotFoundPage from "./pages/NotFoundPage";
import BooyahPanel from "./pages/BooyahPanel";
import PlayersPanel, { PlayerNotesPage, PlayersQueue } from "./pages/PlayersPanel";
import StagesPanel from "./pages/StagesPanel";
import StatisticsPage from "./pages/StatisticsPage";
import VodsPanel, { VodsQueue } from "./pages/VodsPanel";
import VodWatchPage from "./pages/VodWatchPage";
import { DEFAULT_MAIN, notesRosterPath } from "./data/mains";

export default function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route index element={<LandingPage />} />
        <Route path="b0xx" element={<BoxxPage />} />
        <Route path="stats" element={<StatisticsPage />} />
        <Route path="notes">
          <Route index element={<Navigate to={notesRosterPath(DEFAULT_MAIN)} replace />} />
          <Route path=":main" element={<HomePage />} />
          <Route path=":main/:slug" element={<CharacterPage />}>
            <Route index element={<NotesPanel />} />
            <Route path="notes" element={<NotesPanel />} />
            <Route path="players" element={<PlayersPanel />}>
              <Route index element={<PlayersQueue />} />
              <Route path=":playerId" element={<PlayerNotesPage />} />
            </Route>
            <Route path="vods" element={<VodsPanel />}>
              <Route index element={<VodsQueue />} />
              <Route path=":vodId" element={<VodWatchPage />} />
            </Route>
            <Route path="framedata" element={<FramedataPanel />} />
            <Route path="booyah" element={<BooyahPanel />} />
            <Route path="stages" element={<StagesPanel />} />
            <Route path="vs/:opp" element={<Navigate to=".." replace />} />
            <Route path="*" element={<Navigate to="/404" replace />} />
          </Route>
        </Route>
        <Route path="404" element={<NotFoundPage />} />
        <Route path="*" element={<Navigate to="/404" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
