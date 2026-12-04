export class FFmpegError extends Error {
  constructor(message, code = 'FFMPEG_ERROR') {
    super(message);
    this.name = 'FFmpegError';
    this.code = code;
  }
}

export const isVideoFile = (file) =>
  Boolean(file && (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|mpeg|mpg)$/i.test(file.name)));
