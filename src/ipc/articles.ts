// 阅读：文章库（Rust：commands/articles.rs、db/articles.rs）。

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { UnlistenFn } from "@tauri-apps/api/event";

export interface ArticleMeta {
  id: number;
  title: string;
  sourcePath: string | null;
  /** 英文词数 */
  words: number;
  /** 上次读到的位置（0–1） */
  progress: number;
  createdAt: number;
  updatedAt: number;
  openedAt: number | null;
  /** 开头一段纯文字 */
  excerpt: string;
  /** 电子书的作者 */
  author: string | null;
  /** 电子书的章节数；普通文章是 0 */
  chapters: number;
  /** 书里自带的封面（压缩包里的路径，用 bookUrl 读） */
  cover: string | null;
  /** 上次读到的那句话 */
  lastText: string | null;
  /** 读到的那一章叫什么 */
  chapterTitle: string | null;
  /** 没有封面时画封面用：书里的插图（压缩包里的路径）、书里反复出现的难词（空格分开） */
  art: string | null;
  artWords: string | null;
  /** 自己标的读完 / 没读完；null = 按进度算 */
  finished: boolean | null;
  /** 放在哪个书单 */
  groupId: number | null;
  groupName: string | null;
}

export interface ChapterInfo {
  idx: number;
  title: string;
  /** 压缩包里的路径 */
  href: string;
  words: number;
}

export interface TocItem {
  title: string;
  /** 层级，从 0 开始 */
  level: number;
  chapter: number;
  anchor: string | null;
}

export interface BookInfo {
  chapters: ChapterInfo[];
  toc: TocItem[];
  /** 读到第几章、这一章读到的位置（0–1） */
  chapter: number;
  chapterPos: number;
  /** PDF 书：每章开头是原 PDF 第几页（从 1 起）；不是 PDF 为 null */
  pdfPages: number[] | null;
  /** 原版页面看到第几页（0 = 还没看过） */
  pdfPage: number;
  /** 上次用的视图 */
  pdfView: "reflow" | "pages" | null;
}

export interface Article extends ArticleMeta {
  /** Markdown 原文 */
  body: string;
  /** 这次之前上一次打开的时间（前情提要看隔了多久）；第一次打开为 null */
  previousOpen: number | null;
}

export function listArticles(): Promise<ArticleMeta[]> {
  return invoke<ArticleMeta[]>("article_list");
}

export function openArticle(id: number): Promise<Article | null> {
  return invoke<Article | null>("article_open", { id });
}

export function createArticle(body: string, title?: string): Promise<number> {
  return invoke<number>("article_create", { body, title: title?.trim() || null });
}

export function importArticleFiles(paths: string[]): Promise<{ ids: number[]; failed: Array<[string, string]> }> {
  return invoke("article_import_files", { paths });
}

export function renameArticle(id: number, title: string): Promise<void> {
  return invoke("article_rename", { id, title });
}

export function describeArticle(id: number, title: string, author: string): Promise<void> {
  return invoke("article_describe", { id, title, author });
}

export function setFinished(id: number, finished: boolean): Promise<void> {
  return invoke("article_finished", { id, finished });
}

/** 放进书单；group 为 null 时用 name 新建一个。返回书单 id */
export function putInGroup(books: number[], group: number | null, name = ""): Promise<number> {
  return invoke<number>("shelf_group_put", { books, group, name });
}

export function takeOutOfGroup(id: number): Promise<void> {
  return invoke("shelf_group_take_out", { id });
}

export function renameGroup(group: number, name: string): Promise<void> {
  return invoke("shelf_group_rename", { group, name });
}

export function deleteGroup(group: number): Promise<void> {
  return invoke("shelf_group_delete", { group });
}

/** 改正文（不动导入时的原文件），返回新的词数 */
export function updateArticleBody(id: number, body: string): Promise<number> {
  return invoke<number>("article_update_body", { id, body });
}

/** text：屏幕上第一段原文，书架上显示；不给就留着上次的 */
export function setArticleProgress(id: number, progress: number, text?: string): Promise<void> {
  return invoke("article_progress", { id, progress, text });
}

export function openBook(id: number): Promise<BookInfo | null> {
  return invoke<BookInfo | null>("book_open", { id });
}

/** 一章的原文（XHTML） */
export function bookChapter(id: number, idx: number): Promise<string> {
  return invoke<string>("book_chapter", { id, idx });
}

export interface SearchHit {
  chapter: number;
  /** 这一章里的第几处（从 0 起） */
  nth: number;
  /** 在这一章里的大概位置（0–1） */
  pos: number;
  before: string;
  text: string;
  after: string;
}

export interface SearchResults {
  /** 实际找的写法（小写）；whole：整词才算 */
  terms: string[];
  whole: boolean;
  /** 最多 500 处；total 是一共几处 */
  hits: SearchHit[];
  total: number;
  /** 按正则找的：写法（不带两头的 /） */
  regex: string | null;
  /** 正则写错了：哪里不对 */
  error: string | null;
}

/** 在一本书（一篇文章）的正文里找 */
export function searchBook(id: number, query: string): Promise<SearchResults | null> {
  return invoke<SearchResults | null>("book_search", { id, query });
}

/** 正则在排好的各段正文里的命中：[第几段, 起, 止] */
export function bookRegexRanges(pattern: string, paras: string[]): Promise<[number, number, number][]> {
  return invoke<[number, number, number][]>("book_regex_ranges", { pattern, paras });
}

/** PDF 书：记住上次用的视图和原版页面看到第几页 */
export function setBookPdfState(id: number, view: "reflow" | "pages", page: number): Promise<void> {
  return invoke("book_pdf_state", { id, view, page });
}

export function setBookProgress(id: number, chapter: number, pos: number, text?: string): Promise<void> {
  return invoke("book_progress", { id, chapter, pos, text });
}

/** 给以前导入的书补上封面；有更新返回 true */
export function fillCovers(): Promise<boolean> {
  return invoke("article_fill_covers");
}

/** 资源管理器右键「用 Lens 打开」导入、等着打开的文章 id（取走后清空） */
export function takePendingArticle(): Promise<number | null> {
  return invoke<number | null>("article_take_pending");
}

/** 资源管理器里打开的 PDF：路径交给界面用 pdf.js 整理（取走后清空） */
export function takePendingPdfs(): Promise<string[]> {
  return invoke<string[]>("article_take_pending_pdfs");
}

/** Lens 开着时又从资源管理器打开了文章 */
export function onOpenArticle(cb: () => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen("reader:open", () => cb());
}

export function deleteArticle(id: number): Promise<boolean> {
  return invoke<boolean>("article_delete", { id });
}

/** 存语境句（所在段落 + 词在段落里的 UTF-16 区间），返回语境 id；取不出句子时为 null */
export function saveReadingContext(text: string, paragraph: string, sel16: [number, number], title: string, articleId: number): Promise<number | null> {
  return invoke<number | null>("save_in_app_context", { text, paragraph, sel16, title, articleId });
}

export interface Bookmark {
  id: number;
  /** 第几章；普通文章为 0 */
  chapter: number;
  /** 这一章（或整篇）里的位置 0–1 */
  pos: number;
  /** 书签处的一小段原文 */
  label: string;
  createdAt: number;
}

export function listBookmarks(id: number): Promise<Bookmark[]> {
  return invoke("bookmark_list", { id });
}

export function addBookmark(id: number, chapter: number, pos: number, label: string): Promise<number> {
  return invoke("bookmark_add", { id, chapter, pos, label });
}

export function deleteBookmark(bookmark: number): Promise<void> {
  return invoke("bookmark_delete", { bookmark });
}

/** 书库例句：这个词在阅读里的书和文章中出现过的原句（长句已按从句截短，hlStart/hlEnd 为 UTF-16） */
export interface BookExample {
  articleId: number;
  chapter: number;
  pos: number;
  sentence: string;
  hlStart: number;
  hlEnd: number;
  title: string;
  book: boolean;
}

export function bookExamples(query: string): Promise<BookExample[]> {
  return invoke("book_examples", { query });
}
