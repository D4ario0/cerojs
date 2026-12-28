import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { appName, base } from "./shared";

export function baseOptions(): BaseLayoutProps {
  return {
    githubUrl: "https://github.com/D4ario0/cerojs",
    nav: {
      url: `${base}/`,
      title: (
        <span className="flex items-center gap-1 font-semibold tracking-wide ml">
          <img src={`${base}/favicon.svg`} alt="" width={22} height={22} />
          {appName}
        </span>
      ),
    },
  };
}
