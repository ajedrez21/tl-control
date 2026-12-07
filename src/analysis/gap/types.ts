export type GapStatus = "missing" | "done" | "extra";
export type GapReviewStatus = "pending" | "approved" | "rejected";

export interface NcsliteScreen {
  id: string;
  module: string;
  screen: string;
  menuPath: string;
  itemName: string;
  formName: string | null;
  formPath: string | null;
  altForms: string[];
}

export interface NwebScreen {
  id: string;
  module: string;
  screen: string;
  path: string;
  source: "menu" | "route" | "home";
}

export interface ScreenSp {
  name: string;
  usage: "lectura" | "envio" | "desconocido";
  params: string[];
  datosClass: string;
  file: string;
}

export interface ScreenMatch {
  nweb: NwebScreen;
  score: number;
  reason: string;
}

export interface GapItemView {
  id: string;
  status: GapStatus;
  module: string | null;
  screen: string | null;
  menuPath: string | null;
  formName: string | null;
  formPath: string | null;
  nweb: NwebScreen[];
  matchReason: string | null;
  sps: ScreenSp[];
  storyAzureId: number | null;
  beAzureId: number | null;
  feAzureId: number | null;
  reviewStatus: GapReviewStatus;
  publishStatus: string;
  overrideStatus: GapStatus | null;
  prepared: boolean;
  title: string | null;
}

export interface GapScanSummary {
  scanId: string;
  createdAt: string;
  ncsliteCount: number;
  nwebCount: number;
  missing: number;
  done: number;
  extra: number;
  prepared: number;
  approved: number;
  published: number;
  repos: {
    ncslite: { path: string; available: boolean; sha: string | null; error?: string };
    frontend: { path: string; available: boolean; sha: string | null; error?: string };
    backend: { path: string; available: boolean; sha: string | null; error?: string };
  };
  iterationPath: string | null;
  team: string | null;
  warning: string | null;
}
