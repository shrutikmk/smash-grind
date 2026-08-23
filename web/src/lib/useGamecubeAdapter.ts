import { useCallback, useEffect, useState } from "react";
import { gamecubeAdapter, type GamecubeAdapterState } from "./gamecubeAdapter";

export function useGamecubeAdapter(): GamecubeAdapterState & {
  requestAccess: () => Promise<void>;
} {
  const [state, setState] = useState<GamecubeAdapterState>(() => gamecubeAdapter.getState());

  useEffect(() => {
    gamecubeAdapter.start();
    const unsub = gamecubeAdapter.subscribe(setState);
    return () => {
      unsub();
      gamecubeAdapter.stop();
    };
  }, []);

  const requestAccess = useCallback(() => gamecubeAdapter.requestAccess(), []);

  return { ...state, requestAccess };
}
