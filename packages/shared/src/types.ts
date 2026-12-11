export type Source = 'wattpad' | 'ao3';

export type SourceFilter = 'all' | Source;

export type WorkStatus = 'ongoing' | 'completed' | 'unknown';

export type WorkId = `wp:${string}` | `ao3:${string}`;

export interface UnifiedAuthor {
  name: string;
  id: string;
  avatarUrl?: string;
}

export interface UnifiedStats {
  reads: number;
  votes: number;
  parts: number;
  expectedParts?: number | null;
  wordCount?: number;
}

export interface UnifiedTags {
  fandoms?: string[];
  relationships?: string[];
  characters?: string[];
  warnings?: string[];
  categories?: string[];
  freeform: string[];
}

export interface ChapterStub {
  id: string;
  title: string;
  index: number;
  wordCount?: number;
  publishedAt?: string;
  isLocked?: boolean;
  commentCount?: number;
}

export interface UnifiedWork {
  id: WorkId;
  source: Source;
  sourceId: string;
  title: string;
  author: UnifiedAuthor;
  coverUrl: string | null;
  summary: string;
  status: WorkStatus;
  rating?: string;
  language: string;
  stats: UnifiedStats;
  tags: UnifiedTags;
  chapters: ChapterStub[];
  updatedAt: string;
  isLocked?: boolean;
}

export interface UnifiedParagraph {
  index: number;
  paragraphId?: string;
  html: string;
  commentCount?: number;
}

export interface UnifiedChapter {
  id: string;
  workId: WorkId;
  source: Source;
  title: string;
  index: number;
  startNotes?: string;
  endNotes?: string;
  paragraphs: UnifiedParagraph[];
  prevChapterId?: string;
  nextChapterId?: string;
  isLocked?: boolean;
  wordCount?: number;
  votes?: number;
  commentCount?: number;
}

export interface UnifiedComment {
  id: string;
  source: Source;
  author: UnifiedAuthor;
  body: string;
  createdAt: string;
  paragraphId?: string;
  replyCount?: number;
  replies?: UnifiedComment[];
}

export type SearchSort =
  | 'relevance'
  | 'hot'
  | 'new'
  | 'votes'
  | 'reads'
  | 'updated'
  | 'words'
  | 'bookmarks';

export type Ao3Rating =
  | 'not_rated'
  | 'general'
  | 'teen'
  | 'mature'
  | 'explicit';

export type Ao3Category =
  | 'gen'
  | 'f_m'
  | 'm_m'
  | 'f_f'
  | 'multi'
  | 'other';

export interface Ao3Filters {
  fandom?: string;
  includeTags?: string[];
  excludeTags?: string[];
  relationships?: string[];
  characters?: string[];
  categories?: Ao3Category[];
  rating?: Ao3Rating;
  warnings?: string[];
  completedOnly?: boolean;
  singleChapter?: boolean;
  crossover?: 'include' | 'exclude' | 'only';
  minWords?: number;
  maxWords?: number;
  language?: string;
}

export interface WattpadFilters {
  completedOnly?: boolean;
  freeOnly?: boolean;
  mature?: 'all' | 'exclude' | 'only';
  language?: string;
}

export interface SearchQuery {
  source: SourceFilter;
  q?: string;
  tag?: string;
  sort?: SearchSort;
  page?: number;
  limit?: number;
  includeRelated?: boolean;
  ao3?: Ao3Filters;
  wattpad?: WattpadFilters;
}

export interface SearchResult {
  items: UnifiedWork[];
  page: number;
  hasMore: boolean;
  total?: number;
  warnings?: string[];
  relatedItems?: UnifiedWork[];
  relatedTags?: string[];
}

export interface DiscoverShelf {
  id: string;
  title: string;
  source: SourceFilter;
  items: UnifiedWork[];
}

export interface DiscoverResponse {
  featured: UnifiedWork[];
  shelves: DiscoverShelf[];
  warnings?: string[];
}

export function makeWorkId(source: Source, sourceId: string): WorkId {
  return source === 'wattpad' ? `wp:${sourceId}` : `ao3:${sourceId}`;
}

export function parseWorkId(
  id: string,
): { source: Source; sourceId: string } | null {
  if (id.startsWith('wp:') && id.length > 3) {
    return { source: 'wattpad', sourceId: id.slice(3) };
  }
  if (id.startsWith('ao3:') && id.length > 4) {
    return { source: 'ao3', sourceId: id.slice(4) };
  }
  return null;
}
