from typing import List, Dict, Any

MAX_CONTEXT_CHARS = 24_000


class ContextBuilder:
    @staticmethod
    def build_context(retrieved_chunks: List[Dict[str, Any]], max_chars: int = MAX_CONTEXT_CHARS) -> str:
        """
        Builds a token-budgeted, injection-fenced context string from retrieved chunks,
        deduplicating by file path and line range while preserving source metadata.
        """
        if not retrieved_chunks:
            return ""

        context_parts: List[str] = []
        seen_chunks = set()
        used_chars = 0

        for chunk in retrieved_chunks:
            file_path = str(chunk.get("file_path") or "unknown").replace('"', "'")
            raw_content = chunk.get("content")
            if not isinstance(raw_content, str) or not raw_content.strip():
                continue
            start_line = chunk.get("start_line", "unknown")
            end_line = chunk.get("end_line", "unknown")

            chunk_identifier = f"{file_path}:{start_line}-{end_line}"
            if chunk_identifier in seen_chunks:
                continue
            seen_chunks.add(chunk_identifier)

            # Escape closing untrusted_source tags to prevent prompt-injection delimiter breakout
            safe_content = raw_content.replace("</untrusted_source>", "<\\/untrusted_source>")
            formatted = (
                f'<untrusted_source path="{file_path}" lines="{start_line}-{end_line}">\n'
                f"{safe_content}\n"
                "</untrusted_source>\n"
            )
            if used_chars + len(formatted) > max_chars and context_parts:
                break
            if len(formatted) > max_chars:
                formatted = formatted[:max_chars] + "\n</untrusted_source>\n"
            context_parts.append(formatted)
            used_chars += len(formatted)

        return "\n".join(context_parts)
