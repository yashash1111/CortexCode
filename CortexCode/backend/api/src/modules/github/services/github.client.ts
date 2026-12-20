import { GitHubUser, GitHubRepository } from './github.types';

export interface GitHubTreeItem {
  path: string;
  mode: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
}

export interface GitHubPRFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

export class GitHubClient {
  private static readonly API_BASE_URL = 'https://api.github.com';
  private static readonly OAUTH_BASE_URL = 'https://github.com/login/oauth';

  private static buildHeaders(token?: string, accept = 'application/vnd.github.v3+json') {
    const headers: Record<string, string> = {
      Accept: accept,
      'User-Agent': 'CortexCode-AI-Platform',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private static async handleResponse(response: Response, context: string) {
    if (!response.ok) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      const errText = await response.text().catch(() => '');
      if (response.status === 401) {
        const err = new Error(
          'GitHub rejected the credentials (401 Bad credentials). Please reconnect GitHub or generate a valid Personal Access Token with repo and read:user scopes.'
        ) as Error & { status?: number };
        err.status = 401;
        throw err;
      }
      if (response.status === 403 && remaining === '0') {
        const err = new Error(`GitHub API rate limit exceeded (${context}). Please try again later or connect GitHub OAuth.`) as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      throw new Error(`GitHub API error (${response.status}) during ${context}: ${errText.slice(0, 200)}`);
    }
  }

  static getAuthUrl(state: string): string {
    const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
    const apiBase = (process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
    const redirectUri = (
      process.env.GITHUB_CALLBACK_URL ||
      (apiBase ? `${apiBase}/api/github/callback` : '')
    ).trim();

    if (!clientId || !clientSecret || !redirectUri) {
      const err = new Error(
        'GitHub OAuth App is not configured on the server (set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL), or connect using a GitHub Personal Access Token.'
      ) as Error & { status?: number };
      err.status = 503;
      throw err;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'repo,user:email',
      state,
    });
    return `${this.OAUTH_BASE_URL}/authorize?${params.toString()}`;
  }

  static async exchangeCodeForToken(code: string): Promise<string> {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;

    const response = await fetch(`${this.OAUTH_BASE_URL}/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
      signal: AbortSignal.timeout(8_000),
    });

    const data = await response.json();
    if (data.error) {
      throw new Error(data.error_description || 'Failed to exchange code');
    }
    return data.access_token;
  }

  static async getAuthenticatedUser(token: string): Promise<GitHubUser> {
    const response = await fetch(`${this.API_BASE_URL}/user`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(6_000),
    });
    await this.handleResponse(response, 'getAuthenticatedUser');
    return response.json();
  }

  static async getRepositories(token: string, maxPages = 5): Promise<GitHubRepository[]> {
    const allRepos: GitHubRepository[] = [];
    let nextUrl: string | null =
      `${this.API_BASE_URL}/user/repos?visibility=all&affiliation=owner,collaborator,organization_member&per_page=100&sort=updated&direction=desc`;
    let pageCount = 0;

    while (nextUrl && pageCount < maxPages) {
      const response: globalThis.Response = await fetch(nextUrl, {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(10_000),
      });
      await this.handleResponse(response, `getRepositories(page=${pageCount + 1})`);
      const pageData = (await response.json()) as GitHubRepository[];
      if (!Array.isArray(pageData) || pageData.length === 0) break;
      allRepos.push(...pageData);
      pageCount += 1;

      const linkHeader: string = response.headers.get('link') || '';
      const nextMatch: RegExpMatchArray | null = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
      nextUrl = nextMatch ? nextMatch[1] : null;
    }

    // Deduplicate by repo ID in case GitHub pagination shifts during update
    const seen = new Set<number>();
    return allRepos.filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }

  static async listPullRequests(
    owner: string,
    repo: string,
    token?: string,
    state: 'open' | 'closed' | 'all' = 'open',
    perPage = 30
  ): Promise<
    Array<{
      id: number;
      number: number;
      title: string;
      state: string;
      html_url: string;
      user?: { login?: string; avatar_url?: string };
      head?: { ref?: string; sha?: string };
      base?: { ref?: string };
      draft?: boolean;
      created_at?: string;
      updated_at?: string;
      changed_files?: number;
    }>
  > {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}&per_page=${perPage}&sort=updated&direction=desc`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(10_000),
      }
    );
    await this.handleResponse(response, `listPullRequests(${owner}/${repo})`);
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  }

  static async listIssues(
    owner: string,
    repo: string,
    token?: string,
    state: 'open' | 'closed' | 'all' = 'open',
    perPage = 20
  ): Promise<
    Array<{
      id: number;
      number: number;
      title: string;
      state: string;
      html_url: string;
      user?: { login?: string };
      labels?: Array<{ name?: string }>;
      pull_request?: unknown;
      updated_at?: string;
    }>
  > {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${state}&per_page=${perPage}&sort=updated&direction=desc`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(8_000),
      }
    );
    await this.handleResponse(response, `listIssues(${owner}/${repo})`);
    const data = await response.json();
    // GitHub /issues endpoint returns pull requests too — exclude them so only real issues appear
    return Array.isArray(data) ? data.filter((item) => !item.pull_request) : [];
  }

  static async listWorkflowRuns(
    owner: string,
    repo: string,
    token?: string,
    perPage = 10
  ): Promise<
    Array<{
      id: number;
      name?: string;
      status?: string;
      conclusion?: string | null;
      head_branch?: string;
      head_sha?: string;
      html_url?: string;
      created_at?: string;
      event?: string;
    }>
  > {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=${perPage}`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (response.status === 403 || response.status === 404) return [];
    await this.handleResponse(response, `listWorkflowRuns(${owner}/${repo})`);
    const data = (await response.json()) as { workflow_runs?: Array<any> };
    return Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
  }

  static async searchCode(
    owner: string,
    repo: string,
    keyword: string,
    token: string,
    perPage = 8
  ): Promise<Array<{ name: string; path: string; html_url: string }>> {
    const q = encodeURIComponent(`${keyword} repo:${owner}/${repo}`);
    const response = await fetch(`${this.API_BASE_URL}/search/code?q=${q}&per_page=${perPage}`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 403 || response.status === 422 || response.status === 404) return [];
    await this.handleResponse(response, `searchCode(${owner}/${repo})`);
    const data = (await response.json()) as { items?: Array<{ name: string; path: string; html_url: string }> };
    return Array.isArray(data?.items) ? data.items : [];
  }

  static async getRecentCommits(
    owner: string,
    repo: string,
    token?: string,
    perPage = 5
  ): Promise<Array<{ sha: string; commit?: { message?: string; author?: { name?: string; date?: string } } }>> {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${owner}/${repo}/commits?per_page=${perPage}`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(5_000),
      }
    );
    await this.handleResponse(response, `getRecentCommits(${owner}/${repo})`);
    return response.json();
  }

  static async getReadme(owner: string, repo: string, token?: string): Promise<string | null> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/readme`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 404) return null;
    await this.handleResponse(response, `getReadme(${owner}/${repo})`);
    const data = await response.json();
    if (data?.encoding === 'base64' && typeof data.content === 'string') {
      return Buffer.from(data.content, 'base64').toString('utf-8').slice(0, 2500);
    }
    return null;
  }

  static async getRepository(owner: string, repo: string, token?: string): Promise<any> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    await this.handleResponse(response, `getRepository(${owner}/${repo})`);
    return response.json();
  }

  static async listBranches(owner: string, repo: string, token?: string): Promise<Array<{ name: string }>> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/branches?per_page=50`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    await this.handleResponse(response, `listBranches(${owner}/${repo})`);
    return response.json();
  }

  static async getRecursiveTree(owner: string, repo: string, branch: string, token?: string): Promise<GitHubTreeItem[]> {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(15_000),
      }
    );
    await this.handleResponse(response, `getRecursiveTree(${owner}/${repo}@${branch})`);
    const data = await response.json();
    return Array.isArray(data.tree) ? data.tree : [];
  }

  static async getFileContent(owner: string, repo: string, filePath: string, ref: string, token?: string): Promise<string> {
    const response = await fetch(
      `${this.API_BASE_URL}/repos/${owner}/${repo}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`,
      {
        headers: this.buildHeaders(token),
        signal: AbortSignal.timeout(10_000),
      }
    );
    await this.handleResponse(response, `getFileContent(${filePath})`);
    const data = await response.json();
    if (data.encoding === 'base64' && typeof data.content === 'string') {
      return Buffer.from(data.content, 'base64').toString('utf-8');
    }
    throw new Error(`Unsupported encoding for ${filePath}`);
  }

  static async getPullRequest(owner: string, repo: string, prNumber: number, token?: string): Promise<any> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/pulls/${prNumber}`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    await this.handleResponse(response, `getPullRequest(#${prNumber})`);
    return response.json();
  }

  static async getPullRequestFiles(owner: string, repo: string, prNumber: number, token?: string): Promise<GitHubPRFile[]> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/pulls/${prNumber}/files?per_page=100`, {
      headers: this.buildHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    await this.handleResponse(response, `getPullRequestFiles(#${prNumber})`);
    return response.json();
  }

  static async getPullRequestDiff(token: string | undefined, owner: string, repo: string, prNumber: number): Promise<string> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/pulls/${prNumber}`, {
      headers: this.buildHeaders(token, 'application/vnd.github.v3.diff'),
      signal: AbortSignal.timeout(15_000),
    });
    await this.handleResponse(response, `getPullRequestDiff(#${prNumber})`);
    return response.text();
  }

  static async postPullRequestComment(
    token: string,
    owner: string,
    repo: string,
    prNumber: number,
    body: string
  ): Promise<any> {
    const response = await fetch(`${this.API_BASE_URL}/repos/${owner}/${repo}/issues/${prNumber}/comments`, {
      method: 'POST',
      headers: {
        ...this.buildHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body }),
      signal: AbortSignal.timeout(10_000),
    });
    await this.handleResponse(response, `postPullRequestComment(#${prNumber})`);
    return response.json();
  }
}
