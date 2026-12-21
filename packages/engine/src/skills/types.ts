export type SkillSource = 'builtin' | 'user' | 'project';

export interface SkillFrontmatter {
  name: string;
  description: string;
  version?: string;
  license?: string;
  author?: string;
  platforms?: string[];
  tools?: string[];
  tags?: string[];
}

export type SkillSecurityCategory =
  | 'outside-workspace'
  | 'credentials'
  | 'config'
  | 'network'
  | 'shell'
  | 'prompt-injection';

export interface SkillSecurityFlag {
  severity: 'warn' | 'high';
  category: SkillSecurityCategory;
  detail: string;
  file?: string;
  line?: number;
}

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  source: SkillSource;
  dirPath: string;
  skillFilePath: string;
  frontmatter: SkillFrontmatter;
  body: string;
  rawMarkdown: string;
  supportingFiles: string[];
  licenseText?: string;
  trusted: boolean;
  enabled: boolean;
  active: boolean;
  shadowedBy?: SkillSource;
  securityFlags: SkillSecurityFlag[];
  descriptionTokens: number;
  bodyTokens: number;
  loadedAt: number;
}

export interface SkillLoadError {
  dirPath: string;
  filePath: string;
  source: SkillSource;
  message: string;
}

export interface LoadSkillsResult {
  skills: SkillRecord[];
  errors: SkillLoadError[];
}
