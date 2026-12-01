import 'reflect-metadata';
import { Controller, Get } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { TOOL_MODULE, TOOL_NAMES } from '@marsa/channels';
import { ALEX_TOOL_MODULE, ALEX_TOOLS, toolsFor } from '@marsa/module-workflow';
import { MODULES, notLicensedLine } from '@marsa/kernel';
import { CONTROLLERS } from '../src/app.module.ts';
import { Core, InModule } from '../src/common/module.guard.ts';
import { undeclaredNames, undeclaredRoutes } from './support/declarations.ts';

/**
 * Every route, every assistant tool and every chat command declares the module it belongs to (or Core). The checks are plain functions, so they are proved against a
 * fixture that declares nothing: if the checker stopped working the "fails on an undeclared one" tests below would fail the build.
 */
describe('every assistant tool and chat command declares a module', () => {
  it('the assistant tools', () => expect(undeclaredNames(ALEX_TOOLS, ALEX_TOOL_MODULE)).toEqual([]));
  it('the chat commands (WhatsApp and Telegram)', () => expect(undeclaredNames(TOOL_NAMES, TOOL_MODULE)).toEqual([]));
  it('every API route', () => expect(undeclaredRoutes(CONTROLLERS as never)).toEqual([]));
});

describe('the checker catches what is missing (a temporary fixture)', () => {
  @Controller() class Undeclared { @Get('x') x() { return 1; } }
  @Core() @Controller() class DeclaredCore { @Get('y') y() { return 1; } }
  @InModule('customs') @Controller() class DeclaredModule { @Get('z') z() { return 1; } }
  it('a route with no declaration is reported; Core and a module are accepted', () => {
    expect(undeclaredRoutes([Undeclared as never])).toHaveLength(1);
    expect(undeclaredRoutes([Undeclared as never])[0]).toContain('Undeclared.x');
    expect(undeclaredRoutes([DeclaredCore as never, DeclaredModule as never])).toEqual([]);
  });
  it('a tool or command with no declaration, or with a made-up module, is reported', () => {
    expect(undeclaredNames(['a', 'b'], { a: 'core' })).toEqual(['b']);
    expect(undeclaredNames(['a'], { a: 'inbox' })).toEqual(['a']);
  });
});

describe('what the assistant is told about', () => {
  it('a company with no module still gets the Core tools, never a module one', () => {
    const t = toolsFor([]);
    expect(t).toContain('find_job');
    expect(t).not.toContain('quote_status'); expect(t).not.toContain('receivables');
  });
  it('a module adds only its own tools', () => {
    expect(toolsFor(['sales'])).toEqual(expect.arrayContaining(['quote_status', 'win_rate']));
    expect(toolsFor(['sales'])).not.toContain('receivables');
    expect(toolsFor([...MODULES])).toHaveLength(ALEX_TOOLS.length);
  });
  it('the line a person gets is plain and names the module', () => {
    expect(notLicensedLine('customs')).toBe("That's part of the Customs module, which isn't active for your company.");
  });
});
