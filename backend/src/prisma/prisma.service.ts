import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // DATABASE_POOL_MAX: how many connections this process opens. Against real PostgreSQL the
    // default is fine. Against the local `prisma dev` server it must be 1: that server is a
    // single embedded engine, and statements arriving on several connections at once get mixed up
    // ("unnamed prepared statement does not exist", "bind message supplies 2 parameters…") — e.g.
    // every other request fails while a long import is writing. One connection makes requests
    // take turns instead. That is safe here because no `$transaction` callback touches
    // `this.prisma` — everything inside a transaction goes through `tx` — so a transaction can
    // never wait on the connection it is itself holding. Keep it that way.
    const max = Number(process.env.DATABASE_POOL_MAX) || 10;
    super({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max }) });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
