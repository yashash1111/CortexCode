import prisma from '../../../config/prisma';
import { GitHubClient } from './github.client';
import { encryptToken, decryptToken } from '../../../shared/utils/crypto';
import { emitRealtimeEvent } from '../../realtime/socket.service';

export class GitHubService {
  private static async upsertAccountFromToken(userId: string, token: string) {
    const githubUser = await GitHubClient.getAuthenticatedUser(token);
    const accessTokenEncrypted = encryptToken(token);

    const account = await prisma.gitHubAccount.upsert({
      where: { userId },
      update: {
        githubUserId: githubUser.id.toString(),
        username: githubUser.login,
        accessTokenEncrypted,
        avatarUrl: githubUser.avatar_url,
      },
      create: {
        userId,
        githubUserId: githubUser.id.toString(),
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
    const token = (rawToken || '').trim();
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
    const account = await prisma.gitHubAccount.findUnique({ where: { userId } });
    if (!account) throw new Error('GitHub not connected');

    const token = decryptToken(account.accessTokenEncrypted);
    return GitHubClient.getRepositories(token);
  }
}
