import 'reflect-metadata';
import { IncomingMessage } from 'node:http';
import {
  CanActivate,
  Controller,
  Delete,
  Get,
  Global,
  Inject,
  Module,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  createPrismaSoftDeleteExtension,
  OnlyDeleted,
  SoftDeleteModule,
  SoftDeleteService,
} from '@nestarc/soft-delete';
import { PrismaClient } from './generated/client';

type Actor = { id: string; admin: boolean };
type Request = IncomingMessage & { user?: Actor };
const ARTICLES = Symbol('EXTENDED_PRISMA');

const signedIn: CanActivate = {
  canActivate(ctx) {
    if (!ctx.switchToHttp().getRequest<Request>().user) throw new UnauthorizedException();
    return true;
  },
};
const admin: CanActivate = {
  canActivate: (ctx) => ctx.switchToHttp().getRequest<Request>().user?.admin === true,
};

@Controller('articles')
@UseGuards(signedIn)
class ArticlesController {
  constructor(
    @Inject(ARTICLES) private readonly db: Pick<PrismaClient, 'article'>,
    private readonly trash: SoftDeleteService,
  ) {}

  @Get()
  list() {
    return this.db.article.findMany({ select: { id: true } });
  }

  @Delete(':id')
  @UseGuards(admin)
  remove(@Param('id') id: string) {
    return this.db.article.delete({ where: { id } });
  }

  @Get('trash')
  @UseGuards(admin)
  @OnlyDeleted()
  deleted() {
    return this.db.article.findMany();
  }

  @Post(':id/restore')
  @UseGuards(admin)
  restore(@Param('id') id: string) {
    return this.trash.restore('Article', { id });
  }
}

export async function createApp(base: PrismaClient, sessions: Map<string, Actor>) {
  const options = { softDeleteModels: ['Article'], deletedByField: 'deletedBy' };
  const client = base.$extends(createPrismaSoftDeleteExtension(options));

  // Controllers and the restore service must receive the same extended client.
  @Global()
  @Module({ providers: [{ provide: ARTICLES, useValue: client }], exports: [ARTICLES] })
  class DatabaseModule {}

  @Module({
    imports: [
      DatabaseModule,
      SoftDeleteModule.forRoot({
        ...options,
        prismaServiceToken: ARTICLES,
        actorExtractor: (req: Request) => req.user?.id ?? null,
      }),
    ],
    controllers: [ArticlesController],
  })
  class AppModule {}

  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  // Test-only sessions. Resolve identity before SoftDeleteActorMiddleware reads req.user.
  app.use((req: Request, _res: unknown, next: () => void) => {
    req.user = sessions.get(req.headers.authorization ?? '');
    next();
  });
  return app;
}
