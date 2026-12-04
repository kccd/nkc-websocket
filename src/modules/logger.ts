import fsSync from 'fs';
import path from 'path';
import pino, {type DestinationStream, type LoggerOptions} from 'pino';
import pinoPretty from 'pino-pretty';
import {isDev} from './env';

const logDirPath = path.resolve(__dirname, '../../logs');
const logFilePath = path.resolve(logDirPath, 'nkc-websocket.log');

fsSync.mkdirSync(logDirPath, {recursive: true});

const level = isDev ? 'debug' : 'info';

const formatPretty = pinoPretty.prettyFactory({
  colorize: true,
  translateTime: 'yyyy-mm-dd HH:MM:ss',
});

// 通过 process.stdout.write 输出，避免 pino-pretty worker 的 sonic-boom 直写 fd 1 在 Windows 控制台下出现中文与 ANSI 乱码
const consoleStream: DestinationStream = {
  write(msg: string) {
    process.stdout.write(formatPretty(msg));
  },
};

const fileStream = pino.destination({
  dest: logFilePath,
  mkdir: true,
  sync: false,
});

const loggerOptions: LoggerOptions = {
  level,
};

export const logger = pino(
  loggerOptions,
  pino.multistream([
    {level, stream: consoleStream},
    {level, stream: fileStream},
  ]),
);
