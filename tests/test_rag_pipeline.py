import json
from pathlib import Path

import pytest

from src.rag import pipeline


class FakeClient:
    def __init__(self, vectors=None, answer="A grounded answer."):
        self.vectors = vectors
        self.answer = answer
        self.prompts = []
        self.calls = 0
        self.models = self

    def embed_content(self, model, contents, config):
        self.calls += 1
        vectors = self.vectors[:len(contents)] if self.vectors else [[float(i + 1) for i in range(768)] for _ in contents]
        return type("Response", (), {"embeddings": [type("Embedding", (), {"values": v}) for v in vectors]})

    def generate_content(self, model, contents):
        self.prompts.append(contents)
        return type("Response", (), {"text": self.answer})


def test_chunking_overlap_short_and_empty():
    text = "x" * 1100
    chunks = pipeline.chunk_text(text, {"title": "fixture", "id": "fixture"})
    assert [len(chunk["text"]) for chunk in chunks] == [600, 600]
    assert chunks[1]["text"] == text[500:1100]
    assert chunks[0]["source"]["title"] == "fixture"
    assert len(pipeline.chunk_text(" short ", {"title": "short"})) == 1
    assert pipeline.chunk_text(" \n ", {"title": "empty"}) == []


@pytest.mark.parametrize("size,overlap", [(0, 0), (600, -1), (600, 600), (1.5, 0)])
def test_invalid_chunk_parameters(size, overlap):
    with pytest.raises(ValueError):
        pipeline.chunk_text("some text", {}, size, overlap)


def test_load_documents_and_index_cache_reuse(tmp_path):
    source_dir = tmp_path / "knowledge"
    source_dir.mkdir()
    (source_dir / "fixture.md").write_text("DOM means days on market.", encoding="utf8")
    docs = pipeline.load_documents(source_dir, [{"id": "table", "title": "Schema", "text": "Columns: City, ClosePrice."}])
    assert len(docs) == 2
    client = FakeClient()
    index_path = tmp_path / "index.json"
    first = pipeline.index_documents(docs, index_path, client)
    calls = client.calls
    second = pipeline.index_documents(docs, index_path, client)
    assert second["chunks"] == first["chunks"]
    assert client.calls == calls
    index_path.write_text('{broken', encoding="utf8")
    pipeline.index_documents(docs, index_path, client)
    assert client.calls == calls + 1


def test_retrieval_top_four_order_and_fewer_than_four():
    chunks = []
    basis = [[1.0, 0.0], [0.8, 0.6], [0.0, 1.0], [-0.8, 0.6], [-1.0, 0.0]]
    for i, vector in enumerate(basis):
        chunks.append({"text": f"chunk {i}", "chunk_id": str(i), "source": {"id": "s", "title": "Source"}, "embedding": vector})
    # Retrieval consumes the production embedding dimension.
    vectors = [[1.0] + [0.0] * 767]
    chunks = [{**chunk, "embedding": [vector[0], vector[1]] + [0.0] * 766} for chunk, vector in zip(chunks, basis)]
    query = [1.0] + [0.0] * 767
    client = FakeClient([query])
    index = {"chunks": chunks}
    got = pipeline.retrieve("what is this", index, client=client)
    assert len(got) == 4
    assert [x["chunk_id"] for x in got] == ["0", "1", "2", "3"]
    assert len(pipeline.retrieve("question", {"chunks": chunks}, top_k=2, client=client)) == 2


def test_bad_questions_indexes_and_vectors():
    with pytest.raises(ValueError): pipeline.retrieve(" ", {"chunks": []})
    with pytest.raises(ValueError): pipeline.retrieve("question", {"chunks": []})
    with pytest.raises(ValueError): pipeline.retrieve("question", {"chunks": [{}]})
    with pytest.raises(ValueError): pipeline.retrieve("question", {"chunks": []}, top_k=0)


def test_grounded_prompt_and_source_attribution():
    chunk = {"text": "DOM means Days on Market, the number of days a listing is on market.", "chunk_id": "doc:0",
             "source": {"id": "primer-fixture", "title": "DOM fixture"}, "embedding": [1.0] + [0.0] * 767}
    client = FakeClient([[1.0] + [0.0] * 767], "DOM means Days on Market. Sources: DOM fixture")
    result = pipeline.rag_answer("What does DOM mean?", {"chunks": [chunk]}, client)
    assert "Days on Market" in result["answer"]
    assert result["sources"] == ["DOM fixture"]
    assert "only the provided context" in client.prompts[0]
    assert "reference data" in client.prompts[0]
    assert "DOM means Days on Market" in client.prompts[0]


def test_partial_grouped_schema_prompts_partial_column_list():
    chunk = {"text": "Columns: City, ClosePrice.", "chunk_id": "schema:0",
             "source": {"id": "schema-part-1", "title": "Schema part 1 of 2", "group_id": "california_sold_schema", "group_part_count": "2"},
             "embedding": [1.0] + [0.0] * 767}
    client = FakeClient([[1.0] + [0.0] * 767], "This is a partial list: City and ClosePrice. Sources: Schema part 1 of 2")
    pipeline.rag_answer("What columns are in california_sold?", {"chunks": [chunk]}, client)
    assert "Do not claim to provide a complete" in client.prompts[0]
    assert "Only some parts" in client.prompts[0]


def test_partial_non_schema_document_does_not_mark_complete_schema_partial():
    query_embedding = [1.0] + [0.0] * 767
    schema = [
        {"text": "Columns: City, ClosePrice.", "chunk_id": "schema1:0", "source": {"id": "schema-part-1", "title": "Schema part 1", "group_id": "california_sold_schema", "group_part_count": "2"}, "embedding": query_embedding},
        {"text": "Columns: ListPrice, CloseDate.", "chunk_id": "schema2:0", "source": {"id": "schema-part-2", "title": "Schema part 2", "group_id": "california_sold_schema", "group_part_count": "2"}, "embedding": query_embedding},
    ]
    market = [{"text": f"Market detail {i}", "chunk_id": f"market:{i}", "source": {"id": "market", "title": "Market"}, "embedding": query_embedding} for i in range(5)]
    client = FakeClient([query_embedding], "A schema answer. Sources: Schema part 1, Schema part 2")
    pipeline.rag_answer("What columns are in california_sold?", {"chunks": schema + market}, client)
    assert "Only some chunks from source(s)" not in client.prompts[0]
    assert "Only some parts" not in client.prompts[0]


def test_dom_abbreviation_retrieves_verified_reso_definition():
    docs = pipeline.load_documents()
    dom_doc = next(doc for doc in docs if doc["id"] == "reso-dom-terminology")
    dom_chunks = pipeline.chunk_text(dom_doc["text"], {"id": dom_doc["id"], "title": dom_doc["title"]})
    relevant_vector = [1.0] + [0.0] * 767
    unrelated_vector = [0.0, 1.0] + [0.0] * 766
    chunks = [{**chunk, "embedding": relevant_vector} for chunk in dom_chunks]
    chunks.extend({"text": f"Unrelated controlled fixture {i}.", "chunk_id": f"unrelated:{i}",
                   "source": {"id": f"unrelated-{i}", "title": f"Unrelated {i}"},
                   "embedding": unrelated_vector} for i in range(5))

    class DOMAnswer(FakeClient):
        def generate_content(self, model, contents):
            self.prompts.append(contents)
            assert "DOM" in contents and "Days on Market" in contents
            return type("Response", (), {"text": "DOM means Days on Market. RESO notes that the calculation follows local MLS rules. Sources: Reso Dom Terminology"})

    client = DOMAnswer([relevant_vector])
    retrieved = pipeline.retrieve("What does DOM mean?", {"chunks": chunks}, client=client)
    assert len(retrieved) == 4
    assert retrieved[0]["source"]["id"] == "reso-dom-terminology"
    assert "DOM" in retrieved[0]["text"] and "Days on Market" in retrieved[0]["text"]
    result = pipeline.rag_answer("What does DOM mean?", {"chunks": chunks}, client)
    assert "Days on Market" in result["answer"]
    assert result["sources"] == [dom_doc["title"]]


def test_unsupported_question_response():
    chunk = {"text": "A market ratio is ClosePrice divided by ListPrice.", "chunk_id": "x:0",
             "source": {"id": "x", "title": "Metric source"}, "embedding": [1.0] + [0.0] * 767}
    client = FakeClient([[1.0] + [0.0] * 767], pipeline.INSUFFICIENT)
    result = pipeline.rag_answer("Explain an unrelated medical condition", {"chunks": [chunk]}, client)
    assert result["answer"] == pipeline.INSUFFICIENT
    assert result["sources"] == []


def test_embedding_failures_and_generation_failure(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        pipeline.embed_texts(["text"])
    chunk = {"text": "content", "chunk_id": "x", "source": {"title": "X"}, "embedding": [1.0] + [0.0] * 767}
    class Broken(FakeClient):
        def generate_content(self, model, contents): raise RuntimeError("API failure")
    with pytest.raises(pipeline.GeminiRequestError, match="answer generation"):
        pipeline.rag_answer("question", {"chunks": [chunk]}, Broken([[1.0] + [0.0] * 767]))


def test_generation_retries_temporary_503_504_with_bounded_backoff(monkeypatch):
    chunk = {"text": "Grounded context.", "chunk_id": "x", "source": {"title": "Fixture"}, "embedding": [1.0] + [0.0] * 767}
    class Flaky(FakeClient):
        def __init__(self, vectors):
            super().__init__(vectors)
            self.generation_calls = 0
        def generate_content(self, model, contents):
            self.generation_calls += 1
            if self.generation_calls == 1: raise type("ServiceError", (Exception,), {"code": 503, "status": "UNAVAILABLE"})()
            if self.generation_calls == 2: raise type("ServiceError", (Exception,), {"code": 504, "status": "DEADLINE_EXCEEDED"})()
            return type("Response", (), {"text": "Grounded answer. Sources: Fixture"})
    delays = []
    monkeypatch.setattr(pipeline.time, "sleep", delays.append)
    client = Flaky([[1.0] + [0.0] * 767])
    result = pipeline.rag_answer("Question?", {"chunks": [chunk]}, client)
    assert result["answer"].startswith("Grounded answer")
    assert client.generation_calls == 3
    assert delays == [1.0, 2.0]


def test_generation_does_not_retry_quota_or_other_errors(monkeypatch):
    chunk = {"text": "Grounded context.", "chunk_id": "x", "source": {"title": "Fixture"}, "embedding": [1.0] + [0.0] * 767}
    class RateLimited(FakeClient):
        def __init__(self, vectors):
            super().__init__(vectors)
            self.generation_calls = 0
        def generate_content(self, model, contents):
            self.generation_calls += 1
            raise type("ServiceError", (Exception,), {"code": 429, "status": "RESOURCE_EXHAUSTED"})()
    delays = []
    monkeypatch.setattr(pipeline.time, "sleep", delays.append)
    client = RateLimited([[1.0] + [0.0] * 767])
    with pytest.raises(pipeline.GeminiRequestError) as error:
        pipeline.rag_answer("Question?", {"chunks": [chunk]}, client)
    assert error.value.stage == "answer generation"
    assert error.value.status == 429
    assert client.generation_calls == 1
    assert delays == []


def test_three_required_questions_and_paraphrase_use_retrieved_context():
    docs = [
        {"id": "terms", "title": "Term fixture", "text": "DOM (Days on Market) counts how many days a listing is on the market. List-to-close ratio compares the closing price with list price: ClosePrice / ListPrice × 100."},
        {"id": "schema", "title": "Schema fixture", "text": "The verified california_sold columns are City, ClosePrice, ListPrice, CloseDate, DaysOnMarket."},
    ]
    class Grounded(FakeClient):
        def generate_content(self, model, contents):
            self.prompts.append(contents)
            if "california_sold" in contents: answer = "Verified columns include City, ClosePrice, ListPrice, CloseDate, and DaysOnMarket. Sources: Schema fixture"
            elif "ratio" in contents.lower(): answer = "It is the closing price divided by list price, expressed as a percentage. Sources: Term fixture"
            else: answer = "DOM means Days on Market, the time a listing is on market. Sources: Term fixture"
            return type("Response", (), {"text": answer})
    vectors = [[1.0] + [0.0] * 767 for _ in range(2)]
    client = Grounded(vectors)
    chunks = []
    for doc, vector in zip(docs, vectors):
        chunks.extend(pipeline.chunk_text(doc["text"], {"id": doc["id"], "title": doc["title"]}))
    for chunk, vector in zip(chunks, vectors): chunk["embedding"] = vector
    index = {"chunks": chunks}
    for question in ("What does DOM mean?", "What columns are in california_sold?", "What is a list-to-close ratio?", "How long does a listing remain on market?"):
        result = pipeline.rag_answer(question, index, client)
        assert result["retrieved"]
        assert result["sources"]
        assert "Context:" in client.prompts[-1]
