import type { Project } from './api';

// 能挂研究单元的课题：普通课题，和标了可以挂的公共课题（project.hosts_units，0776）
export const hostsUnits = (p: Pick<Project, 'layer' | 'kind'> & { hosts_units?: boolean }) => p.layer !== 'paper' && (p.kind !== 'public' || !!p.hosts_units);
