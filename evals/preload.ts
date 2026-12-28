import "./cache";
import { connectTestDatabase } from "../tests/database";

// Before anything opens a connection.
await connectTestDatabase();
