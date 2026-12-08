import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import AppShell from "./components/AppBar";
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
import PracticeMenu from "./pages/PracticeMenu";
import StatisticsPage from "./pages/StatisticsPage";
import SwitchPage from "./pages/SwitchPage";
import ThronePage from "./pages/ThronePage";
import TestingPage from "./pages/TestingPage";
import VodsPanel, { VodsQueue } from "./pages/VodsPanel";
import VodWatchPage from "./pages/VodWatchPage";
import { DEFAULT_MAIN, notesRosterPath } from "./data/mains";
import { ensureStatsCatchup } from "./lib/stats";

function searchWithoutView(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function LegacyStatsRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: "/practice/stats", search: searchWithoutView(search), hash }} replace />;
}

function PracticeIndex() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const filterKeys = ["main", "tab", "sort", "venue", "year", "from", "to", "vs", "char"];
  if (view === "routines" || view === "stats" || filterKeys.some((key) => params.has(key))) {
    const pathname = view === "routines" ? "/practice/routines" : "/practice/stats";
    return <Navigate to={{ pathname, search: searchWithoutView(search), hash }} replace />;
  }
  return <PracticeMenu />;
}

export default function App() {
  useEffect(() => {
    const kick = () => {
      if (document.visibilityState === "visible") void ensureStatsCatchup();
    };
    kick();
    document.addEventListener("visibilitychange", kick);
    return () => document.removeEventListener("visibilitychange", kick);
  }, []);

  return (
    <ErrorBoundary>
      <Routes>
        <Route element={<AppShell />}>
        <Route index element={<LandingPage />} />
        <Route path="b0xx" element={<BoxxPage />} />
        <Route path="practice">
          <Route index element={<PracticeIndex />} />
          <Route path="stats" element={<StatisticsPage view="stats" />} />
          <Route path="routines" element={<StatisticsPage view="routines" />} />
          <Route path="throne" element={<ThronePage />} />
        </Route>
        <Route path="stats" element={<LegacyStatsRedirect />} />
        <Route path="switch" element={<SwitchPage />} />
        <Route path="throne" element={<Navigate to="/practice/throne" replace />} />
        <Route path="testing" element={<TestingPage />} />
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
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}
