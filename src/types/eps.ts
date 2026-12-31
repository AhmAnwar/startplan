import type { ProjectBundle } from './io';

export interface EpsNode {
  id: string;
  code: string;
  name: string;
  nameAr?: string;
  parentId: string | null;
  order: number;
  responsibleManager?: string;
}

export interface ProjectSummary {
  id: string;
  epsId: string;
  code: string;
  name: string;
  nameAr?: string;
  startDate: string;
  finishDate: string;
  dataDate: string;
  activityCount: number;
  updatedAt: string;
  isSample?: boolean;
}

export interface ProjectRecord extends ProjectSummary {
  snapshot: ProjectBundle;
}

export type EpsTreeRow =
  | {
      kind: 'eps';
      node: EpsNode;
      depth: number;
      startDate: string;
      finishDate: string;
      activityCount: number;
      projectCount: number;
      hasChildren: boolean;
    }
  | {
      kind: 'project';
      project: ProjectSummary;
      depth: number;
    };

export interface EpsPortfolioBackup {
  app: 'StartPlanEPS';
  schemaVersion: 1;
  exportedAt: string;
  epsNodes: EpsNode[];
  projectRecords: ProjectRecord[];
}
