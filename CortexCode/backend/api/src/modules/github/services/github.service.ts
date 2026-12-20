import prisma from '../../../config/prisma';
import { GitHubClient } from './github.client';
import { GitHubRepository } from './github.types';
import { encryptToken, decryptToken } from '../../../shared/utils/crypto';
import { emitRealtimeEvent } from '../../realtime/socket.service';

const repoCache = new Map<string, { repos: GitHubRepository[]; expiresAt: number }>();
const REPO_CACHE_TTL_MS = 60 * 1000;

export class GitHubService {
  static invalidateUserRepoCache(userId: string) {
    repoCache.delete(userId);
  }

  private static async upsertAccountFromToken(userId: string, token: string) {
    const githubUser = await GitHubClient.getAuthenticatedUser(token);
    const githubUserId = githubUser.id.toString();
    const accessTokenEncrypted = encryptToken(token);

    let previousOwnerId: string | null = null;

    const account = await prisma.$transaction(async (tx) => {
      // If this GitHub account was previously linked to another CortexCode user,
      // transfer ownership atomically now that the current user proved live OAuth/PAT ownership.
      const existingByGithub = await tx.gitHubAccount.findUnique({
        where: { githubUserId },
        select: { id: true, userId: true },
      });
      if (existingByGithub && existingByGithub.userId !== userId) {
        previousOwnerId = existingByGithub.userId;
        await tx.gitHubAccount.delete({
          where: { id: existingByGithub.id },
        });
      }

      return tx.gitHubAccount.upsert({
        where: { userId },
        update: {
          githubUserId,
          username: githubUser.login,
          accessTokenEncrypted,
          avatarUrl: githubUser.avatar_url,
        },
        create: {
          userId,
          githubUserId,
          username: githubUser.login,
          accessTokenEncrypted,
          avatarUrl: githubUser.avatar_url,
        },
        select: {
          id: true,
          userId: true,
          githubUserId: true,
          username: true,
          avatarUrl: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });

    if (previousOwnerId) {
      this.invalidateUserRepoCache(previousOwnerId);
    }
    this.invalidateUserRepoCache(userId);

    emitRealtimeEvent({
      eventId: `github_connected_${userId}_${Date.now()}`,
      type: 'activity',
      userId,
      title: 'GitHub Connected',
      summary: `Connected GitHub account @${account.username}`,
      data: { githubConnected: true, username: account.username },
    });

    return account;
  }

  static async processCallback(userId: string, code: string) {
    const token = await GitHubClient.exchangeCodeForToken(code);
    return this.upsertAccountFromToken(userId, token);
  }

  static async connectWithToken(userId: string, rawToken: string) {
    const token = (rawToken || '')
      .trim()
      .replace(/^(Bearer|token)\s+/i, '')
      .replace(/^['"]|['"]$/g, '')
      .trim();
    if (!token || token.length < 10) {
      const err = new Error('A valid GitHub Personal Access Token is required.') as Error & { status?: number };
      err.status = 400;
      throw err;
    }
    return this.upsertAccountFromToken(userId, token);
  }

  static async getAccount(userId: string) {
    return prisma.gitHubAccount.findUnique({
      where: { userId },
      select: {
        id: true,
        userId: true,
        githubUserId: true,
        username: true,
        avatarUrl: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  static async disconnect(userId: string) {
    await prisma.gitHubAccount.deleteMany({
      where: { userId },
    });
    this.invalidateUserRepoCache(userId);
    emitRealtimeEvent({
      eventId: `github_disconnected_${userId}_${Date.now()}`,
      type: 'activity',
      userId,
      title: 'GitHub Disconnected',
      summary: 'Disconnected GitHub integration',
      data: { githubConnected: false },
    });
  }

  static async getRepositories(userId: string) {
    const cached = repoCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.repos;
    }

    const account = await prisma.gitHubAccount.findUnique({ where: { userId } });
    if (!account) throw new Error('GitHub not connected');

    const token = decryptToken(account.accessTokenEncrypted);
    const repos = await GitHubClient.getRepositories(token);
    repoCache.set(userId, { repos, expiresAt: Date.now() + REPO_CACHE_TTL_MS });
    return repos;
  }

  /**
   * Build live, evidence-based GitHub repository context for AI chat when a user's GitHub is connected.
   */
  static async getChatContextForUser(userId: string, prompt: string): Promise<string> {
    const account = await prisma.gitHubAccount.findUnique({
      where: { userId },
      select: { username: true, accessTokenEncrypted: true },
    });
    if (!account) return '';

    let token = '';
    try {
      token = decryptToken(account.accessTokenEncrypted);
    } catch {
      return `\n\n[CONNECTED GITHUB STATUS]\nGitHub account @${account.username} is linked, but the stored token could not be decrypted. Ask the user to reconnect GitHub in Settings.`;
    }

    let repos: GitHubRepository[] = [];
    try {
      const cached = repoCache.get(userId);
      if (cached && cached.expiresAt > Date.now()) {
        repos = cached.repos;
      } else {
        repos = await GitHubClient.getRepositories(token);
        repoCache.set(userId, { repos, expiresAt: Date.now() + REPO_CACHE_TTL_MS });
      }
    } catch (err: any) {
      const msg = err?.message || 'GitHub API error';
      return `\n\n[CONNECTED GITHUB STATUS]\nGitHub account @${account.username} is connected, but fetching live repositories failed (${msg}). Do NOT fabricate repository details; inform the user of this error if they asked about their GitHub repositories.`;
    }

    const topRepos = repos.slice(0, 15);
    const repoSummaryLines = topRepos.map(
      (r) =>
        `- ${r.full_name} (${r.private ? 'private' : 'public'}, lang: ${r.language || 'unknown'}, default branch: ${r.default_branch || 'main'}, stars: ${r.stargazers_count ?? 0})${r.description ? `: ${r.description}` : ''}`
    );

    const lowerPrompt = prompt.toLowerCase();
    const matchedRepo = topRepos.find(
      (r) => lowerPrompt.includes(r.full_name.toLowerCase()) || lowerPrompt.includes(r.name.toLowerCase())
    );

    let detailBlock = '';
    if (matchedRepo) {
      const [owner, repoName] = matchedRepo.full_name.split('/');
      const branch = matchedRepo.default_branch || 'main';
      if (owner && repoName) {
        const [tree, commits, branches, readme] = await Promise.all([
          GitHubClient.getRecursiveTree(owner, repoName, branch, token).catch(() => []),
          GitHubClient.getRecentCommits(owner, repoName, token, 5).catch(() => []),
          GitHubClient.listBranches(owner, repoName, token).catch(() => []),
          GitHubClient.getReadme(owner, repoName, token).catch(() => null),
        ]);
        const filePaths = tree
          .filter((item) => item.type === 'blob')
          .slice(0, 50)
          .map((item) => item.path);
        const commitLines = commits.map(
          (c) => `- ${c.sha.slice(0, 7)}: ${(c.commit?.message || '').split('\n')[0]}`
        );
        const branchNames = branches.slice(0, 10).map((b) => b.name);
        detailBlock = [
          `\n[LIVE REPOSITORY DETAILS FOR ${matchedRepo.full_name} (${branch})]`,
          branchNames.length > 0 ? `Branches: ${branchNames.join(', ')}` : '',
          filePaths.length > 0 ? `Files (${filePaths.length} shown):\n${filePaths.join('\n')}` : '',
          commitLines.length > 0 ? `Recent Commits:\n${commitLines.join('\n')}` : '',
          readme ? `README excerpt:\n${readme}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      }
    }

    return `\n\n[CONNECTED GITHUB CONTEXT — @${account.username}]\nAuthorized Repositories (${repos.length} total, showing up to 15 most recently updated):\n${repoSummaryLines.join('\n')}${detailBlock}\nUse ONLY this verified live GitHub data when answering repository questions; never invent files or commits.`;
  }
}
