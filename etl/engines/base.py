"""Common engine adapter contract."""
from __future__ import annotations
from abc import ABC, abstractmethod

class EngineAdapter(ABC):
    name: str

    @abstractmethod
    def transform(self, df, steps):
        """Apply supported pipeline transformations and return a dataframe-like result."""
        raise NotImplementedError

    def close(self):
        """Release engine resources when applicable."""
