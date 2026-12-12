import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../platform/authz/decorators';
import { EngineHealthService } from './engine-health.service';

/**
 * Premortem PM-13: something outside DCC must be able to ask "does the publishing engine answer?" and be told without signing in, so that the
 * server's uptime monitor (`deploy/uptime-monitor.ps1` of the platform) can alert a person. Like `health/ready` it carries no detail: a state
 * word and nothing else (no address, no engine name, no error text). 200 while the engine answers, has not been asked yet, or has been quiet
 * for less than `DCC_ENGINE_DOWN_AFTER_SECONDS`; 503 once it counts as down. It asks the engine itself when the last answer is old.
 */
@Controller()
@SkipThrottle()
export class EngineHealthController {
  constructor(private readonly health: EngineHealthService) {}

  @Public()
  @Get('health/engine')
  async engine() {
    const { state } = await this.health.healthNow();
    if (state === 'down') throw new ServiceUnavailableException({ status: 'down' });
    return { status: state };
  }
}
