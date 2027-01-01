"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isSceneDesk, SceneStage } from "@/components/player/SceneStage";

export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  // One stage for every scene, so going between them keeps the room and only
  // changes what is on the desk.
  if (isSceneDesk(pathname)) return <SceneStage key="desk">{children}</SceneStage>;

  return (
    <div key={pathname} className="flex flex-1 flex-col animate-page-fade">
      {children}
    </div>
  );
}
