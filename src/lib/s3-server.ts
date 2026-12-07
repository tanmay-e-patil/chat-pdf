import "server-only";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { randomUUID } from "crypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { env } from "./env/server";
import { isLocalStorageEnabled, readLocalObject } from "./local-storage";
import { S3 } from "./s3/S3Client";

export async function downloadFromS3(file_key: string) {
  console.log(file_key);
  try {
    if (isLocalStorageEnabled()) {
      const bytes = await readLocalObject(file_key);
      if (!bytes) return null;
      const fileName = path.join(os.tmpdir(), `pdf-${randomUUID()}.pdf`);
      fs.writeFileSync(fileName, bytes);
      return fileName;
    }

    const obj = await S3.send(
      new GetObjectCommand({
        Bucket: env.NEXT_PUBLIC_S3_BUCKET_NAME,
        Key: file_key,
      }),
    );

    const file_name = path.join(os.tmpdir(), `pdf-${randomUUID()}.pdf`);
    if (obj.Body) {
      const bytes = await obj.Body.transformToByteArray();
      fs.writeFileSync(file_name, Buffer.from(bytes));
    }
    return file_name;
  } catch (error) {
    console.error(error);
    return null;
  }
}
