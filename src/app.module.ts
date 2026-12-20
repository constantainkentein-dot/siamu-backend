import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AgentModule } from './agent/agent.module.js';

@Module({
  imports: [PrismaModule, AgentModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
